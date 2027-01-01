// 稿子、设置、提词窗。面板、大窗口、命令都从这里走。
import { AtlasError, audio, closePanel, look, openWindow, prompter, type Prompting, say, speech, toast, why } from "atlas-sdk";
import { computed, signal } from "nsh";
import { saved } from "../shared/saved";
import { marksOf } from "./words";

export interface Script {
  id: string;
  title: string;
  text: string;
}
export type Mode = "even" | "voice" | "follow";
export const FIRST = {
  mode: "even" as Mode, pace: 1, size: 28, gap: 1.4, align: "left" as "left" | "center", mirror: false, back: 0.9, count: true, language: "", mic: "",
  /** 拖到哪、多大：中间、上边、宽、高。没动过是空的。 */
  place: null as number[] | null, docked: true,
};
export type Options = typeof FIRST;

const scripts = saved<Script[]>("scripts", []);
const options = saved<Partial<Options>>("options", {});
/** 上次念的是哪份。 */
const last = saved("last", "");
export const ready = scripts.ready;
export const now = (): Options => ({ ...FIRST, ...options() });

/** 正在改、还没存的。 */
const drafts = signal<Record<string, Partial<Script>>>({});
export const all = computed(() => scripts().map((one) => ({ ...one, ...drafts()[one.id] })));
export const byId = (id: string | null) => all().find((one) => one.id === id);
export const nameOf = (one: Script) => one.title.trim() || (one.text.split("\n").map((line) => marksOf(line).reduceRight((s, m) => s.slice(0, m.from) + s.slice(m.to), line).split(/[。！？!?]|\. /)[0]!.trim()).find(Boolean) ?? "").slice(0, 40) || say("未命名", "Untitled");

let timer: ReturnType<typeof setTimeout> | undefined;
export function edit(id: string, next: Partial<Script>): void {
  drafts.update((old) => ({ ...old, [id]: { ...old[id], ...next } }));
  clearTimeout(timer);
  timer = setTimeout(() => void flush().catch((error: unknown) => {
    console.warn(String(error));
    toast(say("未能保存稿子，请先不要关闭窗口", "Couldn’t save the script. Don’t close the window yet."), true);
  }), 500);
}
/** 马上存好。没存成会抛错，没存的还留着。 */
export async function flush(): Promise<void> {
  clearTimeout(timer);
  const mine = drafts();
  if (!Object.keys(mine).length) return;
  await scripts.set(all());
  drafts.update((old) => Object.fromEntries(Object.entries(old).filter(([id, one]) => mine[id] !== one)));
}
/** 新的一份。已经有一份空的就用它。 */
export async function create(): Promise<string> {
  await flush();
  const blank = all().find((one) => !one.title.trim() && !one.text.trim());
  if (blank) return blank.id;
  const id = String(Date.now());
  await scripts.set([{ id, title: "", text: "" }, ...all()]);
  return id;
}
/** 删掉的，按先后排，能一份一份放回来。 */
export const gone = signal<{ script: Script; at: number }[]>([]);
export async function drop(id: string): Promise<void> {
  await flush();
  const at = all().findIndex((one) => one.id === id);
  const script = all()[at];
  if (!script) return;
  await scripts.set(all().filter((one) => one.id !== id));
  if (script.title.trim() || script.text.trim()) gone.update((old) => [...old, { script, at }]);
}
export async function putBack(): Promise<string | undefined> {
  const one = gone().at(-1);
  if (!one) return;
  await flush();
  await scripts.set(all().toSpliced(one.at, 0, one.script));
  gone.update((old) => old.slice(0, -1));
  return one.script.id;
}

/** 提词窗里也能改快慢、开关跟读、拖动，改了的记下来。 */
let open: Promise<Prompting> | undefined;
const shown = signal(false);
export const strip = {
  on: () => shown(),
  async stop(): Promise<void> {
    const old = open;
    open = undefined;
    shown.set(false);
    (await old?.catch(() => undefined))?.();
  },
};
/** 开着提词窗才说。 */
const tell = async (say: (now: Prompting) => unknown) => { if (open) say(await open); };
let asking = false;
/** 用户在提词窗里打开了要听声音的走法，或者第一次这样开始：先要麦克风，再告诉它。 */
async function ask(): Promise<void> {
  if (asking) return;
  asking = true;
  const yes = await allow().catch(() => false);
  asking = false;
  await tell((now) => now.answer(yes));
}
export async function change(next: Partial<Options>): Promise<void> {
  await options.set({ ...options(), ...next });
  await tell((now) => now.set(next));
}
/** 从第几个字开始念。 */
export async function start(script: Script | undefined, at = 0): Promise<void> {
  if (!script?.text.trim()) return toast(say("这份稿子是空的", "This script is empty"), true);
  await options.ready;
  await flush();
  await last.set(script.id);
  closePanel();
  // 已经开着的由它自己换稿子，窗口不闪
  const mine = prompter.open(script.text, at, now(), {
    onLook: (next) => void options.set({ ...options(), ...next }),
    onAsk: () => void ask(),
    onEnd(reason) {
      if (open !== mine) return;
      open = undefined;
      shown.set(false);
      if (reason) toast(why(reason), true);
    },
  });
  open = mine;
  shown.set(true);
  await mine.catch((error: unknown) => {
    if (open === mine) { open = undefined; shown.set(false); }
    throw error;
  });
}
/** 上次那份；没念过就最上面一份，一份都没有就去写。 */
export async function again(): Promise<void> {
  await Promise.all([scripts.ready, last.ready]);
  const script = byId(last()) ?? all()[0];
  if (script) await start(script);
  else openWindow("desk", { id: "new" });
}
export const lastId = () => last();
export const need = (what: "pause" | "faster" | "slower" | "back") => async () => {
  if (strip.on()) await tell((now) => now.press(what));
  else toast(say("提词器未打开", "The teleprompter isn’t open"), true);
};
/** 开着就当场换；没开着就记下来，下次照这个走。 */
export async function toggleFollow(): Promise<void> {
  if (strip.on()) return tell((now) => now.press("follow"));
  await options.ready;
  const mode = now().mode === "follow" ? "even" : "follow";
  await pick(mode);
  toast(mode === "follow" ? say("跟读已打开，下次会随你的朗读滚动", "Follow me is on. Next time the script scrolls with your voice.") : say("跟读已关闭，改为匀速滚动", "Follow me is off. Scrolling is steady again."));
}

/** 跟读准备得怎么样了。`mic` 是麦克风许没许，`ask` 是还没问过。 */
export interface Ears {
  language: string;
  name: string;
  pack: "ready" | "download" | "none";
  mic: "yes" | "ask" | "no";
}
/** 用户没答应这个工具用麦克风。系统那边许没许，每次都去问。 */
const barred = signal(false);
export const refused = () => barred();
const asked = signal(0);
/** 刚许了麦克风、下好了识别包，再问一次。 */
export const recheck = () => asked.update((n) => n + 1);
export const round = () => asked();
export const earsFor = (text: string): Promise<Ears> => speech.ready({ language: now().language, text: text.slice(0, 2000) }).then((have) => (barred() ? { ...have, mic: "no" } : have));
async function allow(): Promise<boolean> {
  try {
    const yes = await audio.allowMic();
    barred.set(false);
    return yes;
  } catch (error) {
    if (!(error instanceof AtlasError && error.code === "denied")) throw error;
    barred.set(true);
    return false;
  } finally {
    recheck();
  }
}
/** 换走法。要听声音的，这时才问用户和系统要麦克风。 */
export async function pick(mode: Mode): Promise<void> {
  await change({ mode });
  if (mode !== "even") await allow();
}
/** 下到几成了；没在下是空的。 */
export const loading = signal<number | null>(null);
export async function fetchPack(language: string): Promise<void> {
  if (loading() !== null) return;
  loading.set(0);
  await speech.fetch(language, { onProgress: loading.set }).finally(() => {
    loading.set(null);
    recheck();
  });
}
/** 语速写成一分钟多少字。 */
export const paceText = (pace: number) => (look().chinese ? `${Math.round(pace * 240)} 字/分` : `${Math.round(pace * 140)} words/min`);
export function timeText(seconds: number): string {
  const s = Math.round(seconds);
  return s < 60 ? say(`约 ${s} 秒`, `About ${s} s`) : say(`约 ${Math.floor(s / 60)} 分${s % 60 >= 5 ? ` ${s % 60} 秒` : "钟"}`, `About ${Math.floor(s / 60)} min${s % 60 >= 5 ? ` ${s % 60} s` : ""}`);
}
export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
