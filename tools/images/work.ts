// 图片处理的东西都在这里：手上的图、做哪件活、每件活的选项、做到哪了。窗口只管画。
import { files as disk, image, type ImageMake, type ImageStep, type Job as Going, type MadeImage, openWindow, pdf as papers, say, selection, toast, working } from "atlas-sdk";
import { signal, untracked } from "nsh";
import { each, type Made, nameOf, savedText } from "../shared/files";
import { saved } from "../shared/saved";
import { sizeText } from "../shared/units";
import { done, paint, rest } from "../shared/fileBar";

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

/** 上次真的动手做的是哪件，拖到菜单栏图标上的照它做。空的是还没做过。 */
const last = saved<Job | "">("last", "");

export const job = signal<Job>("convert");
export const pics = signal<Pic[]>([]);
export const picked = signal<string | null>(null);
export const made = signal<Made[]>([]);
export const busy = signal<{ at: number; text: string; left: string } | null>(null);
export const failed = signal("");
/** 现在看着的那张。没点过就是第一张。 */
export const current = () => pics().find((p) => p.path === picked()) ?? pics()[0];
export const madeOf = (path: string) => made().find((m) => m.file === path);
const asPdf = (one: Job) => one === "convert" && convert().to === "pdf";
export const pdf = () => asPdf(job());
/** 这件活做得了的。 */
export const ready = () => pics().filter((p) => !p.failed && fits(p.path));

/** 现在能不能做，不能就说为什么。 */
export function problem(one: Job = job()): string {
  if (one === "convert") return convert().resize === "none" || Number(convert().amount) >= 1 ? "" : say("尺寸必须是大于 0 的数字", "The size must be a number greater than 0");
  if (one === "shrink") return Number(shrink().limit) >= 0 ? "" : say("大小必须是数字", "The size must be a number");
  if (mark().kind === "text") return mark().text.trim() ? "" : say("请先输入水印文字", "Enter the watermark text first");
  return mark().logo ? "" : say("请先选择水印图片", "Choose a watermark image first");
}
/** 现在的选项，一变就要重新试。 */
export function options(): Record<string, unknown> {
  if (job() === "convert") return { job: "convert", ...convert(), quality: Number(convert().quality), amount: Number(convert().amount) };
  if (job() === "shrink") return { job: "shrink", quality: Number(shrink().quality), limit: Number(shrink().limit), replace: shrink().replace };
  return { job: "watermark", ...mark(), size: Number(mark().size), alpha: Number(mark().alpha) };
}

const resizing = (): ImageStep[] => (convert().resize === "none" ? [] : convert().resize === "percent" ? [{ do: "resize", percent: Number(convert().amount) }] : [{ do: "resize", longest: Number(convert().amount) }]);
const STRIP: ImageStep = { do: "strip" };
/** 换格式：`steps` 是先改尺寸，`strip` 是去掉照片里的拍摄信息。 */
export const converted = (path: string, one: { to: ImageMake["as"]; quality: number; steps: ImageStep[]; strip: boolean }, where: ImageMake = {}) =>
  image.make(path, [...one.steps, ...(one.strip ? [STRIP] : [])], { as: one.to, quality: one.quality, ...where });
/** 压小，存在旁边。`null` 是已经够小，没有写。 */
export const shrunk = (path: string, one: { quality: number; limit: number }, where: ImageMake = {}) =>
  image.make(path, [], { smaller: true, quality: one.quality, under: one.limit * 1000 || undefined, add: say(" 小", " small"), ...where });
/** 照现在的选项做一张。`null` 是已经够小，没有写。`held` 是只试试，不碰用户的文件夹；`replace` 是换掉原图。 */
export function make(path: string, held: boolean, onProgress?: (at: number) => void, one: Job = job(), replace = shrink().replace): Going<MadeImage | null> {
  const where = (add?: string): ImageMake => (held ? { to: "held", add: undefined } : { add, onProgress });
  // PDF 里的一页就是一张 JPG，预览时照它算
  if (one === "convert") return converted(path, { to: asPdf(one) ? "jpg" : (convert().to as ImageMake["as"]), quality: Number(convert().quality), steps: resizing(), strip: convert().strip }, where());
  if (one === "shrink") return shrunk(path, { quality: Number(shrink().quality), limit: Number(shrink().limit) }, { ...where(say(" 小", " small")), ...(replace && !held ? { to: "replace" as const } : {}) });
  const { kind, text, logo, color, size, alpha, place } = mark();
  const look = { do: "mark" as const, size: Number(size), alpha: Number(alpha), place: place as "tile" };
  return image.make(path, [kind === "text" ? { ...look, text, color } : { ...look, image: logo }, STRIP], { quality: 0.93, ...where(say(" 水印", " watermarked")) });
}
export function noteOf(one: MadeImage | null): string {
  if (!one) return say("已经够小，未处理", "Already small enough, left unchanged");
  return job() === "shrink" ? savedText(one.old, one.size) : `${one.width} × ${one.height}${job() === "convert" ? `  ${sizeText(one.size)}` : ""}`;
}
/** 几张合成一个 PDF，一张一页。 */
function book(paths: string[], step: (at: number, text: string) => void): { done: Promise<Made[]>; stop: () => void } {
  const going = papers.fromImages(paths, { quality: Number(convert().quality), steps: resizing(), onProgress: (at) => step(at, "") });
  let stopped = false;
  const done = going.then(
    (one) => paths.map((file, n): Made => ({ file, ...(n ? {} : { out: one.path, size: one.size }), note: say(`第 ${n + 1} 页`, `Page ${n + 1}`) })),
    (error: unknown) => { throw stopped ? new Error(say("已取消", "Canceled")) : error; },
  );
  return { done, stop: () => { stopped = true; going.stop(); } };
}

/** 上一轮换掉了原图，手上的大小和小图都旧了。 */
let stale = false;
let round = 0;
/** 读每张多大，一次读一些，几百张也不会让人干等。 */
async function look(paths: string[]): Promise<void> {
  const mine = round;
  for (let at = 0; at < paths.length && mine === round; at += 24) {
    const part = paths.slice(at, at + 24);
    const about = await disk.info(part).catch((error: Error) => { failed.set(error.message); return null; });
    if (!about) return;
    const found = await Promise.all(part.map(async (path, n): Promise<Pic> => {
      try {
        const [{ width, height }, small] = await Promise.all([image.info(path), image.thumb(path, 160)]);
        return { path, size: about[n]?.size, width, height, image: small };
      } catch (error) {
        return { path, failed: (error as Error).message };
      }
    }));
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
  if (busy()) return toast(say("正在处理，完成后再添加", "Still working. Add more when it’s done."), true);
  const good = paths.map((p) => p.replace(/\/$/, "")).filter((p) => TYPES.includes(extOf(p)));
  if (!good.length) return void (paths.length && failed.set(say("不支持此类文件", "This kind of file isn’t supported")));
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
  return seconds < 60 ? say(`大约剩余 ${seconds} 秒`, `About ${seconds} s left`) : say(`大约剩余 ${Math.ceil(seconds / 60)} 分钟`, `About ${Math.ceil(seconds / 60)} min left`);
}
let stop: (() => void) | undefined;
export const cancel = () => stop?.();
export async function go(): Promise<void> {
  const files = ready().map((p) => p.path);
  if (busy() || made().length) return;
  const why = files.length ? problem() : pics().length ? say("这些图片不支持此操作，请换一种处理方式", "None of these images support this task. Try another one.") : say("请先选择图片", "Choose some images first");
  failed.set(why);
  if (why) return;
  void last.set(job());
  const began = Date.now();
  const replacing = job() === "shrink" && shrink().replace;
  busy.set({ at: 0, text: "", left: "" });
  const step = (at: number, text: string) => busy.set({ at, text, left: leftText(at, (Date.now() - began) / 1000) });
  const work = pdf() ? book(files, step) : each(files, async (file, onStop, onProgress) => {
    const going = make(file, false, onProgress);
    onStop(going.stop);
    const one = await going;
    return { out: one?.path, size: one?.size, note: noteOf(one) };
  }, step, 3);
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

/** 拖到菜单栏图标上的：照上次的任务和设置再做一遍，都存成新文件。没做过、设置没填好的，打开窗口看过再做。 */
export async function dropped(files: string[]): Promise<void> {
  await Promise.all([last, convert, shrink, mark].map((one) => one.ready));
  const good = files.filter((p) => TYPES.includes(extOf(p)));
  if (!good.length) return toast(say("没有可以处理的图片", "No supported images"), true);
  const what = last();
  const can = what ? good.filter((p) => fits(p, what)) : [];
  if (!what || !can.length || problem(what)) return begin(what || "convert", good);
  const count = (n: number) => `${n} image${n === 1 ? "" : "s"}`;
  const title = say(`正在处理 ${can.length} 张图片`, `Processing ${count(can.length)}`);
  const step = (at: number) => paint(title, at);
  step(0);
  const work = asPdf(what) ? book(can, step) : each(can, async (file, onStop, onProgress) => {
    const going = make(file, false, onProgress, what, false);
    onStop(going.stop);
    const one = await going;
    return { out: one?.path, size: one ? one.old - one.size : 0 };
  }, step, 3);
  const all = await working(title, work.done, work.stop).finally(rest);
  const [outs, bad] = [all.filter((m) => m.out), all.filter((m) => m.failed)];
  done(!bad.length);
  const saved = all.reduce((sum, m) => sum + (m.size ?? 0), 0);
  const said = asPdf(what) ? say(`已合成 PDF，共 ${can.length} 页`, `Created a PDF with ${can.length} page${can.length === 1 ? "" : "s"}`)
    : !outs.length ? say("图片已经够小，未处理", "Already small enough, left unchanged")
    : what === "convert" ? say(`已将 ${outs.length} 张图片转换为 ${convert().to.toUpperCase()}`, `Converted ${count(outs.length)} to ${convert().to.toUpperCase()}`)
    : what === "shrink" ? say(`已压缩 ${outs.length} 张图片，节省 ${sizeText(saved)}`, `Compressed ${count(outs.length)}, ${sizeText(saved)} saved`)
    : say(`已为 ${outs.length} 张图片添加水印`, `Added a watermark to ${count(outs.length)}`);
  const skipped = files.length - can.length;
  if (bad.length) return toast(say(`${bad.length} 张图片未能处理。${nameOf(bad[0]!.file)}：${bad[0]!.failed}`, `${count(bad.length)} couldn’t be processed. ${nameOf(bad[0]!.file)}: ${bad[0]!.failed}`), true);
  toast(said + (skipped ? say(`，另有 ${skipped} 个文件不支持`, `, ${skipped} unsupported file${skipped === 1 ? "" : "s"} skipped`) : ""));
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
