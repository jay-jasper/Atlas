// 转写和字幕共用的东西：手上的录音和字幕、各自做到哪了。转好的字幕一按就到字幕那一页接着调。
import { openWindow, program, say, selection } from "atlas-sdk";
import { signal } from "nsh";
import { type Made, run } from "../shared/files";
import { saved } from "../shared/saved";
import { type Doc, rates } from "./cues";

export type Page = "make" | "subtitles";
export const SOUNDS = ["mp3", "m4a", "wav", "aac", "aiff", "caf", "flac", "mp4", "mov", "m4v"];
export const SUBS = ["srt", "ass", "ssa", "vtt"];
const extOf = (path: string) => path.split(".").at(-1)!.toLowerCase();

export const page = signal<Page>("make");
/** 收不下的文件，说一声。 */
export const refused = signal("");

/** 大约还要多久。刚开始算不准，先不写。 */
export function leftText(at: number, spent: number): string {
  if (spent < 3 || at < 0.02) return "";
  const seconds = Math.ceil((spent * (1 - at)) / at);
  return seconds < 60 ? say(`大约还要 ${seconds} 秒`, `About ${seconds} s left`) : say(`大约还要 ${Math.ceil(seconds / 60)} 分钟`, `About ${Math.ceil(seconds / 60)} min left`);
}

/** 一列文件和做它们的程序。做成的记着，再加新的只做新的；改了选项就都重做。 */
function batch(name: string, options: () => Record<string, unknown>, problem: () => string) {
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
    async go() {
      const now = todo();
      if (busy() || !now.length) return;
      failed.set(problem());
      if (failed()) return;
      const began = Date.now();
      busy.set({ files: now, at: 0, text: "", left: "" });
      const work = run(name, { ...options(), files: now }, { step: (at, text) => busy.set({ files: now, at, text, left: leftText(at, (Date.now() - began) / 1000) }) });
      stop = work.stop;
      try {
        const made = await work.done;
        results.update((all) => ({ ...all, ...Object.fromEntries(made.map((m) => [m.file, m])) }));
      } catch (error) {
        failed.set((error as Error).message);
      }
      stop = undefined;
      busy.set(null);
    },
  };
}

export const options = saved("options", { language: "", format: "txt", hints: "" });
export const sounds = batch(
  "transcribe",
  () => ({ language: options().language, format: options().format, hints: options().hints.split(/[,，、\n]/).map((s) => s.trim()).filter(Boolean) }),
  () => "",
);

export const shift = signal("");
export const speed = signal(rates()[0]!.value);
export const format = signal("");
export const language = signal("");
/** 推后几秒；没写是 0，写错了是 `NaN`。 */
export const seconds = () => (shift().trim() ? Number(shift().replace("−", "-")) : 0);
export const subs = batch(
  "subtitles",
  () => ({ shift: seconds(), speed: Number(speed()), format: format(), to: language() }),
  () => (Number.isFinite(seconds()) ? "" : say("秒数写成 1.5 或 -2 这样", "Write the seconds like 1.5 or -2")),
);

/** 打开过的字幕，读一次就记着。 */
export const docs = signal<Record<string, Doc | { failed: string }>>({});
export async function open(path: string): Promise<void> {
  if (docs()[path]) return;
  const doc = await program.json<Doc>("subtitles", ["open", path]).catch((error: Error) => ({ failed: error.message }));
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
  refused.set(paths.length && !heard.length && !written.length ? say("这种文件处理不了", "This kind of file isn’t supported") : "");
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
