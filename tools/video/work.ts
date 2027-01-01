// 压视频和只留声音：界面和菜单栏图标用的是同一份设置、同一种做法。
import { media, openCommand, say, toast, working } from "atlas-sdk";
import { each, type Made, nameOf, savedText } from "../shared/files";
import { saved } from "../shared/saved";
import { sizeText } from "../shared/units";
import { done, paint, rest } from "../shared/fileBar";

export const TYPES = ["mp4", "mov", "m4v", "3gp", "avi", "mpg", "mpeg", "mts", "m2ts"];
export const options = saved("shrink", { job: "shrink", level: "0.055", limit: "", height: "0", hevc: "h264" });
/** 上次做的是哪样，拖到菜单栏图标上的照它做。空的是还没做过。 */
export const last = saved<"shrink" | "gif" | "">("last", "");
export const shrinking = () => options().job === "shrink";
export const limit = () => (options().limit.trim() ? Number(options().limit) : 0);
export const fine = () => !shrinking() || (Number.isFinite(limit()) && limit() >= 0);

export async function make(file: string, onStop: (stop: () => void) => void, onProgress: (at: number) => void): Promise<Omit<Made, "file">> {
  if (!shrinking()) {
    const job = media.convert(file, { as: "m4a", onProgress });
    onStop(job.stop);
    const made = await job;
    return { out: made.path, note: sizeText(made.size) };
  }
  const same = /\.mp4$/i.test(file); // 不然和原来的撞名字
  const job = media.convert(file, { as: "mp4", level: Number(options().level), under: limit() * 1e6 || undefined, height: Number(options().height) || undefined, hevc: options().hevc === "hevc", add: same ? say(" 已压缩", " compressed") : undefined, onProgress });
  onStop(job.stop);
  const made = await job;
  if (!made) return { note: say("已经够小，未处理", "Already small enough, left unchanged") };
  return { out: made.path, note: made.size < made.old ? savedText(made.old, made.size) : sizeText(made.size) };
}

/** 拖到菜单栏图标上的。GIF 每次都要挑剪哪一段，没做过的要先看一眼设置，都打开界面。 */
export async function dropped(files: string[]): Promise<void> {
  await Promise.all([last.ready, options.ready]);
  const good = files.filter((path) => TYPES.includes(path.split(".").at(-1)!.toLowerCase()));
  if (!good.length) return toast(say("没有可以处理的视频", "No supported videos"), true);
  if (last() !== "shrink" || !fine()) return openCommand(last() || "shrink", { files: good });
  const title = good.length > 1 ? say(`正在处理 ${good.length} 个视频`, `Processing ${good.length} videos`) : say(`正在处理 ${nameOf(good[0]!)}`, `Processing ${nameOf(good[0]!)}`);
  const step = (at: number) => paint(title, at);
  step(0);
  const work = each(good, make, step);
  const all = await working(title, work.done, work.stop).finally(rest);
  const [outs, bad] = [all.filter((one) => one.out), all.filter((one) => one.failed)];
  done(!bad.length);
  if (bad.length) return toast(say(`${bad.length} 个视频未能处理。${nameOf(bad[0]!.file)}：${bad[0]!.failed}`, `${bad.length} video${bad.length === 1 ? "" : "s"} couldn’t be processed. ${nameOf(bad[0]!.file)}: ${bad[0]!.failed}`), true);
  if (all.length === 1) return toast(say(`${nameOf(all[0]!.out ?? all[0]!.file)}：${all[0]!.note}`, `${nameOf(all[0]!.out ?? all[0]!.file)}: ${all[0]!.note}`));
  toast(say(`已处理 ${outs.length} 个视频`, `Processed ${outs.length} video${outs.length === 1 ? "" : "s"}`) + (outs.length < all.length ? say(`，${all.length - outs.length} 个已经够小`, `, ${all.length - outs.length} already small enough`) : ""));
}
