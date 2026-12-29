// 图片处理的东西都在这里：手上的图、做哪件活、每件活的选项、做到哪了。窗口只管画。
import { openWindow, program, say, selection, toast } from "atlas-sdk";
import { signal, untracked } from "nsh";
import { type Made, nameOf, run } from "../shared/files";
import { saved } from "../shared/saved";

export type Job = "convert" | "shrink" | "watermark";
export interface Pic {
  path: string;
  size?: number;
  width?: number;
  height?: number;
  image?: string;
  failed?: string;
}
export const TYPES = ["heic", "heif", "jpg", "jpeg", "png", "webp", "avif", "tif", "tiff", "bmp", "gif", "dng", "cr2", "cr3", "nef", "arw", "raf"];
/** 每件活认哪些。别的留在单子里，但是写明白做不了。 */
const FITS: Record<Job, string[]> = {
  convert: TYPES, shrink: ["png", "jpg", "jpeg", "heic", "avif", "gif", "webp"], watermark: ["png", "jpg", "jpeg", "heic", "avif", "webp", "tif", "tiff"],
};
const extOf = (path: string) => path.split(".").at(-1)!.toLowerCase();
export const fits = (path: string, one: Job = job()) => FITS[one].includes(extOf(path));

export const convert = saved("convert", { to: "jpg", quality: "0.85", resize: "none", amount: "1920", strip: true });
export const shrink = saved("shrink", { quality: "0.72", limit: "", replace: false });
export const mark = saved("watermark", { kind: "text", text: "", logo: "", color: "#FFFFFF", size: "0.2", alpha: "0.6", place: "bottom-right" });

export const job = signal<Job>("convert");
export const pics = signal<Pic[]>([]);
export const picked = signal<string | null>(null);
export const made = signal<Made[]>([]);
export const busy = signal<{ at: number; text: string; left: string } | null>(null);
export const failed = signal("");
/** 现在看着的那张。没点过就是第一张。 */
export const current = () => pics().find((p) => p.path === picked()) ?? pics()[0];
export const madeOf = (path: string) => made().find((m) => m.file === path);
export const pdf = () => job() === "convert" && convert().to === "pdf";
/** 这件活做得了的。 */
export const ready = () => pics().filter((p) => !p.failed && fits(p.path));

/** 现在能不能做，不能就说为什么。 */
export function problem(): string {
  if (job() === "convert") return convert().resize === "none" || Number(convert().amount) >= 1 ? "" : say("尺寸要写大于 0 的数字", "The size must be a number above 0");
  if (job() === "shrink") return Number(shrink().limit) >= 0 ? "" : say("大小要写数字", "The size must be a number");
  if (mark().kind === "text") return mark().text.trim() ? "" : say("先写水印的字", "Enter the watermark text first");
  return mark().logo ? "" : say("先选一张水印图片", "Choose a watermark image first");
}
/** 给程序的选项。 */
export function options(): Record<string, unknown> {
  if (job() === "convert") return { job: "convert", ...convert(), quality: Number(convert().quality), amount: Number(convert().amount) };
  if (job() === "shrink") return { job: "shrink", quality: Number(shrink().quality), limit: Number(shrink().limit), replace: shrink().replace };
  return { job: "watermark", ...mark(), size: Number(mark().size), alpha: Number(mark().alpha) };
}

/** 上一轮换掉了原图，手上的大小和小图都旧了。 */
let stale = false;
let round = 0;
/** 读每张多大，一次读一些，几百张也不会让人干等。 */
async function look(paths: string[]): Promise<void> {
  const mine = round;
  for (let at = 0; at < paths.length && mine === round; at += 24) {
    const found = await program.json<Pic[]>("images", ["looks", ...paths.slice(at, at + 24)]).catch((error: Error) => { failed.set(error.message); return []; });
    if (mine === round) pics.update((all) => all.map((p) => found.find((f) => f.path === p.path) ?? p));
  }
}
/** 改了选项或者换了活，就是新的一轮。 */
export function again(): void {
  failed.set("");
  if (made().length) made.set([]);
  if (!stale) return;
  stale = false;
  void look(pics().map((p) => p.path));
}
/** 收下图片。`fresh` 是换掉手上的；做完一轮再加，也从头来。 */
export function take(paths: string[], fresh = false): void {
  if (busy()) return toast(say("正在做，做完再加", "Still working. Add more when it’s done"), true);
  const good = paths.map((p) => p.replace(/\/$/, "")).filter((p) => TYPES.includes(extOf(p)));
  if (!good.length) return void (paths.length && failed.set(say("这种文件处理不了", "This kind of file isn’t supported")));
  const old = fresh || made().length ? [] : pics();
  if (fresh || made().length) { round++; picked.set(null); }
  stale = false;
  made.set([]);
  failed.set("");
  const more = [...new Set(good)].filter((p) => !old.some((o) => o.path === p));
  pics.set([...old, ...more.map((path) => ({ path }))]);
  void look(more);
}
export function drop(path: string): void {
  if (busy()) return;
  const at = pics().findIndex((p) => p.path === path);
  if (picked() === path) picked.set((pics()[at + 1] ?? pics()[at - 1])?.path ?? null);
  pics.set(pics().filter((p) => p.path !== path));
}
/** 往前或往后挪一个，PDF 按这个顺序排。 */
export function move(path: string, by: number): void {
  const next = pics().filter((p) => p.path !== path);
  const at = pics().findIndex((p) => p.path === path);
  next.splice(Math.max(0, at + by), 0, pics()[at]!);
  pics.set(next);
}
export function clear(): void {
  stop?.();
  round++;
  stale = false;
  pics.set([]);
  picked.set(null);
  made.set([]);
  failed.set("");
}
export function turn(next: Job): void {
  if (busy() || next === job()) return;
  job.set(next);
  again();
}

/** 大约还要多久。刚开始算不准，先不写。 */
export function leftText(at: number, spent: number): string {
  if (spent < 3 || at < 0.02) return "";
  const seconds = Math.ceil((spent * (1 - at)) / at);
  return seconds < 60 ? say(`大约还要 ${seconds} 秒`, `About ${seconds} s left`) : say(`大约还要 ${Math.ceil(seconds / 60)} 分钟`, `About ${Math.ceil(seconds / 60)} min left`);
}
let stop: (() => void) | undefined;
export const cancel = () => stop?.();
export async function go(): Promise<void> {
  const files = ready().map((p) => p.path);
  if (busy() || made().length) return;
  const why = files.length ? problem() : pics().length ? say("这几张做不了这件事，换一件试试", "None of these can be done here. Try another task") : say("先选图片", "Choose some images first");
  failed.set(why);
  if (why) return;
  const began = Date.now();
  const replacing = job() === "shrink" && shrink().replace;
  busy.set({ at: 0, text: "", left: "" });
  const work = run("images", { ...options(), files }, { step: (at, text) => busy.set({ at, text, left: leftText(at, (Date.now() - began) / 1000) }) });
  stop = work.stop;
  try {
    made.set(await work.done);
    stale = replacing && made().some((m) => m.out);
  } catch (error) {
    failed.set((error as Error).message);
    // 停在半路，可能已经换掉了几张
    if (replacing) { stale = true; again(); failed.set((error as Error).message); }
  }
  stop = undefined;
  busy.set(null);
}
export const outs = () => made().flatMap((m) => (m.out ? [m.out] : []));
/** 一轮下来：做成几张、没成几张、一共省了多少字节。 */
export function tally(): { good: number; bad: number; spared: number } {
  const all = made();
  return {
    good: all.filter((m) => m.out).length, bad: all.filter((m) => m.failed).length,
    spared: all.reduce((sum, m) => sum + (m.out && m.size ? (pics().find((p) => p.path === m.file)?.size ?? m.size) - m.size : 0), 0),
  };
}

/** 从命令进来：到这件活，图用给的；没给就看访达里选中的。 */
export async function begin(next: Job, given?: string[]): Promise<void> {
  untracked(() => turn(next));
  openWindow("desk");
  if (given?.length) return take(given, true);
  const { files: found } = await selection.read().catch(() => ({ files: [] as string[] }));
  const good = (found ?? []).filter((p) => TYPES.includes(extOf(p)));
  if (good.length && !busy()) take(good);
}
