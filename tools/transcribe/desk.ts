// 转写和字幕共用的东西：手上的录音和字幕、各自做到哪了。转好的字幕一按就到字幕那一页接着调。
import { files as disk, type Heard, type Job, language as tongues, openWindow, say, selection, speech } from "atlas-sdk";
import { computed, signal } from "nsh";
import { type Made, nameOf } from "../shared/files";
import type { Fix } from "../shared/fixes";
import { gate, hearing, SPEECH, translator, WINDOWS } from "../shared/models";
import { saved } from "../shared/saved";
import { type Doc, rates } from "./cues";
import { type Format, written } from "./script";
import { badNote, parse, plain, shifted, write } from "./subtitles";

export type Page = "make" | "subtitles";
/** AIFF、CAF 是苹果的格式，Windows 自己解不了。 */
export const SOUNDS = ["mp3", "m4a", "wav", "aac", ...(WINDOWS ? [] : ["aiff", "caf"]), "flac", "mp4", "mov", "m4v"];
export const SUBS = ["srt", "ass", "ssa", "vtt"];
const extOf = (path: string) => path.split(".").at(-1)!.toLowerCase();

export const page = signal<Page>("make");
/** 收不下的文件，说一声。 */
export const refused = signal("");

/** 大约还要多久。刚开始算不准，先不写。 */
export function leftText(at: number, spent: number): string {
  if (spent < 3 || at < 0.02) return "";
  const seconds = Math.ceil((spent * (1 - at)) / at);
  return seconds < 60 ? say(`大约还需 ${seconds} 秒`, `About ${seconds} s left`) : say(`大约还需 ${Math.ceil(seconds / 60)} 分钟`, `About ${Math.ceil(seconds / 60)} min left`);
}

/** 做一个文件要用的：说做到哪了，交出怎么停。 */
interface Doing {
  step: (at: number) => void;
  /** 这一步能停，停了就抛错。 */
  hold: <T>(job: Job<T>) => Job<T>;
}
/** 一列文件和怎么做一个。做成的记着，再加新的只做新的。`after` 是做完一批接着做什么，`before` 是这一批开始以前要备好什么。 */
function batch(make: () => (file: string, doing: Doing) => Promise<Omit<Made, "file">>, problem: () => string, after?: (made: Made[]) => Promise<void>, before?: () => Job<unknown>) {
  const files = signal<string[]>([]);
  const picked = signal<string | null>(null);
  const results = signal<Record<string, Made>>({});
  const busy = signal<{ files: string[]; at: number; text: string; left: string } | null>(null);
  const failed = signal("");
  let stop: (() => void) | undefined;
  const todo = () => files().filter((f) => !results()[f] || results()[f]!.failed);
  return {
    files, picked, results, busy, failed, problem, todo,
    current: () => files().find((f) => f === picked()) ?? files()[0],
    outs: () => files().flatMap((f) => (results()[f]?.out ? [results()[f]!.out!] : [])),
    /** `fresh` 是换掉手上的；正在做就只往后加。 */
    add(paths: string[], fresh = false) {
      const old = fresh && !busy() ? [] : files();
      files.set([...new Set([...old, ...paths])]);
      // 正在做别的，就先看刚交来的这个；平时不预先选着哪个
      if (fresh) picked.set(busy() ? paths[0]! : null);
      failed.set("");
    },
    drop(path: string) {
      if (picked() === path) picked.set(null);
      files.set(files().filter((f) => f !== path));
    },
    /** 选项变了，做过的不算数。 */
    again() {
      failed.set("");
      if (!busy() && Object.keys(results()).length) results.set({});
    },
    clear() {
      stop?.();
      files.set([]);
      picked.set(null);
      results.set({});
      failed.set("");
    },
    cancel: () => stop?.(),
    async go(now = todo()) {
      if (busy() || !now.length) return;
      failed.set(problem());
      if (failed()) return;
      let began = Date.now();
      busy.set({ files: now, at: 0, text: "", left: "" });
      // 中途改了设置，这一批还照开始时的
      const one = make();
      let halted = false;
      let halt = () => {};
      stop = () => { halted = true; halt(); };
      try {
        if (before) {
          const job = before();
          halt = job.stop;
          await job.catch((error: Error) => { throw halted ? new Error(say("已取消", "Canceled")) : error; });
          if (halted) throw new Error(say("已取消", "Canceled"));
          began = Date.now(); // 等用户点、下载花的时间不算进“大约还需”
        }
        const made: Made[] = [];
        // 一个一个做，一个失败不影响别的
        for (const [n, file] of now.entries()) {
          const text = now.length > 1 ? `${n + 1}/${now.length}  ${nameOf(file)}` : nameOf(file);
          const step = (part: number) => { const at = (n + part) / now.length; busy.set({ files: now, at, text, left: leftText(at, (Date.now() - began) / 1000) }); };
          step(0);
          made.push(await one(file, { step, hold: (job) => { halt = job.stop; if (halted) job.stop(); return job; } }).then((done) => ({ file, ...done }), (error: Error) => ({ file, failed: error.message })));
          if (halted) throw new Error(say("已取消", "Canceled"));
        }
        results.update((all) => ({ ...all, ...Object.fromEntries(made.map((m) => [m.file, m])) }));
        await after?.(made);
      } catch (error) {
        failed.set((error as Error).message);
      }
      stop = undefined;
      busy.set(null);
    },
  };
}

/** Windows 上要下载的模型：听写的一份，翻译的一份。 */
export const ears = gate();
export const tongue = gate();
export const options = saved("options", { language: "", format: "txt" as Format, hints: "" });
/** 听错的词固定改成什么。 */
export const fixes = saved<Fix[]>("fixes", []);
/** 听到的话留着，换格式、改错词都不用再听。`asked` 是照哪些设置听的。 */
const heard = signal<Record<string, Heard & { asked: string }>>({});
/** 哪个录音的哪种格式存在哪，存的是什么字。 */
const kept = signal<Record<string, Partial<Record<Format, { out: string; text: string }>>>>({});
const asked = () => JSON.stringify([options().language, options().hints]);
const all = batch(
  () => {
    const [language, words, how] = [options().language, options().hints.split(/[,，、\n]/).map((s) => s.trim()).filter(Boolean), asked()];
    return async (file, { step, hold }) => {
      const got = await hold(speech.listen({ file, ...(language ? { language } : {}), words, onProgress: step }));
      heard.update((old) => ({ ...old, [file]: { ...got, asked: how } }));
      return {};
    };
  },
  () => "",
  async (made) => {
    const good = made.filter((m) => !m.failed);
    await fixes.ready.catch(() => {});
    await save(good.map((m) => m.file)).catch((error: Error) => all.failed.set(say(`转写已完成，但未能保存：${error.message}`, `Transcribed, but couldn’t save: ${error.message}`)));
  },
  WINDOWS ? () => ears.run(SPEECH, hearing) : undefined,
);
export const sounds = {
  ...all,
  outs: () => all.files().flatMap((path) => Object.values(kept()[path] ?? {}).map((one) => one.out)),
  clear() {
    all.clear();
    heard.set({});
    kept.set({});
  },
};
/** 现在这种格式的稿子，每个转好的都有。 */
const scripts = computed(() => {
  const [format, words] = [options().format, fixes()];
  return Object.fromEntries(all.files().filter((path) => heard()[path]).map((path) => [path, written(heard()[path]!, format, nameOf(path).replace(/\.[^.]+$/, ""), words)]));
});
/** 这个录音转成了什么：稿子、听到的语言，存过的话存在哪。 */
export function script(path: string) {
  const one = heard()[path];
  if (!one) return null;
  const old = kept()[path]?.[options().format];
  return { text: scripts()[path] ?? "", language: one.name, out: old?.out, saved: old?.text === scripts()[path] };
}
/** 转好了，但现在这种格式还没存过，或者存完又改了错词。 */
export const unsaved = () => all.files().filter((path) => script(path)?.saved === false);
/** 听过以后又换了语言、添了术语的，要重听才管用。 */
export const outdated = () => all.files().filter((path) => heard()[path] && heard()[path]!.asked !== asked());
export async function save(paths = unsaved()): Promise<void> {
  const format = options().format;
  const texts = Object.fromEntries(paths.map((path) => [path, scripts()[path]!]));
  if (!paths.length) return;
  const made: Made[] = await Promise.all(paths.map((file) => disk.beside(file, texts[file]!, { end: format }).then((out) => ({ file, out }), (error: Error) => ({ file, failed: error.message }))));
  kept.update((old) => ({ ...old, ...Object.fromEntries(made.filter((m) => m.out).map((m) => [m.file, { ...old[m.file], [format]: { out: m.out!, text: texts[m.file]! } }])) }));
  const bad = made.find((m) => m.failed);
  if (bad) throw new Error(bad.failed);
}

export const shift = signal("");
export const speed = signal(rates()[0]!.value);
export const format = signal("");
export const language = signal("");
/** 推后几秒；没写是 0，写错了是 `NaN`。 */
export const seconds = () => (shift().trim() ? Number(shift().replace("−", "-")) : 0);
export const subs = batch(
  () => {
    const [by, times, wanted, to] = [seconds(), Number(speed()), format(), language()];
    return async (file, { step, hold }) => {
      const old = parse(await disk.read(file));
      const next = shifted(old, by, times);
      if (!next.lines.length) throw new Error(say("提前过多，没有剩余的字幕", "That shift leaves no subtitles"));
      let more: string[] | undefined;
      if (to) {
        // 逐条里的换行先并起来，回来才对得上
        const texts = next.lines.map((line) => plain(line.text, next.format).replace(/\n/g, " "));
        const from = await tongues.detect(texts.slice(0, 40).join("\n"));
        let count = 0;
        const turn = (extra: object) => { count = 0; return tongues.translate(texts, { from: from ?? undefined, to, ...extra, onPart: () => step(++count / texts.length) }); };
        more = await hold(WINDOWS ? tongue.run(translator(to), (go) => turn(go ? { ...go, download: true } : {})) : turn({ download: true }));
      }
      const end = wanted || next.format;
      const out = await disk.beside(file, write(next, end, more), { end, add: end === extOf(file) ? say(" 已编辑", " edited") : "" });
      return { out, note: badNote(old) };
    };
  },
  () => (Number.isFinite(seconds()) ? "" : say("请输入 1.5 或 -2 这样的秒数", "Enter seconds like 1.5 or -2")),
);

/** 打开过的字幕，读一次就记着。 */
export const docs = signal<Record<string, Doc | { failed: string }>>({});
export async function open(path: string): Promise<void> {
  if (docs()[path]) return;
  const doc = await disk.read(path).then((text): Doc => {
    const one = parse(text);
    return { format: one.format, note: badNote(one), cues: one.lines.map((line) => [line.from, line.to, plain(line.text, one.format).trim()]) };
  }).catch((error: Error) => ({ failed: error.message }));
  docs.update((all) => ({ ...all, [path]: doc }));
}
/** 每个片子差几秒都不一样，换了字幕就从头调。 */
function untuned(): void {
  shift.set("");
  speed.set(rates()[0]!.value);
}
/** 转好的字幕，拿去调。只调这一个，别的不跟着改。 */
export function tune(path: string): void {
  if (!subs.busy() && !(subs.files().length === 1 && subs.files()[0] === path)) untuned();
  subs.add([path], true);
  page.set("subtitles");
}

/** 收下文件，录音归录音，字幕归字幕；现在这一页一个都没收到，就到收到的那一页。 */
export function take(paths: string[], fresh = false): void {
  const of = (types: string[]) => paths.filter((p) => types.includes(extOf(p)));
  const [heard, written] = [of(SOUNDS), of(SUBS)];
  refused.set(paths.length && !heard.length && !written.length ? say("不支持此类文件", "This kind of file isn’t supported") : "");
  if (heard.length) sounds.add(heard, fresh);
  if (written.length) {
    // 同名的可能是刚改过的，重新读
    docs.update((all) => Object.fromEntries(Object.entries(all).filter(([path]) => !written.includes(path))));
    if (fresh && !subs.busy()) untuned();
    subs.add(written, fresh);
  }
  if (page() === "make" && !heard.length && written.length) page.set("subtitles");
  if (page() === "subtitles" && !written.length && heard.length) page.set("make");
}
export function clear(): void {
  sounds.clear();
  subs.clear();
  docs.set({});
  refused.set("");
  untuned();
  format.set("");
  language.set("");
}

/** 从命令进来：到这一页，文件用给的；没给就看访达里选中的。 */
export async function begin(next: Page, given?: string[]): Promise<void> {
  page.set(next);
  openWindow("desk");
  if (given?.length) return take(given, true);
  const { files: found } = await selection.read().catch(() => ({ files: [] as string[] }));
  const good = (found ?? []).filter((p) => [...SOUNDS, ...SUBS].includes(extOf(p)));
  if (good.length) take(good);
}
