// 轮到谁了：文件算不算、日程该在什么时候。只判断，不碰电脑。
import type { CalendarEvent } from "atlas-sdk";
import type { When } from "./rules";

/** `.zip, 截屏`：扩展名或者名字里的字，有一个对上就算。 */
export function matches(name: string, match = ""): boolean {
  const lower = name.toLowerCase();
  const parts = match.toLowerCase().split(/[,，、]/).map((part) => part.trim()).filter(Boolean);
  return !parts.length || parts.some((part) => (part.startsWith(".") ? lower.endsWith(part) : lower.includes(part)));
}
export const endOf = (name: string) => /[^.]\.([^.]+)$/.exec(name)?.[1]!.toLowerCase() ?? "";
/** 还没下载完的、藏起来的不算。 */
export const whole = (name: string) => !name.startsWith(".") && !["download", "crdownload", "part", "partial", "tmp", "aria2", "opdownload"].includes(endOf(name));

type Event = Pick<CalendarEvent, "title" | "start" | "end" | "guests" | "allDay">;
/** 这条看不看这一场，看的话该在什么时候跑。 */
function moment(when: When, one: Event): number | undefined {
  if (one.allDay || (when.guests && !one.guests) || !matches(one.title, when.match)) return undefined;
  return when.moment === "end" ? one.end : when.moment === "start" ? one.start : one.start - 60_000 * (when.minutes ?? 5);
}
/**
 * 从上次看到现在，轮到了哪几场。每次都照日历现在的样子算，所以改期、取消不用另外处理。
 * 同一场常常在两份日历里都有，只算一次。
 */
export function due<T extends Event>(when: When, all: T[], after: number, now: number): T[] {
  const seen = new Set<string>();
  return all.filter((one) => {
    const at = moment(when, one);
    if (at === undefined || at <= after || at > now) return false;
    const key = `${at} ${one.title}`;
    return !seen.has(key) && Boolean(seen.add(key));
  });
}
/** 从什么时候接着看。睡过、停过太久、钟往回拨过，错过的就不补，是 `undefined`。 */
export const since = (last: number, now: number) => (now > last && now - last < 90_000 ? last : undefined);

const KINDS: [string, string, string][] = [
  ["pkg dmg xip mpkg iso msi exe", "安装包", "Installers"],
  ["png jpg jpeg jpe gif webp heic heif avif tif tiff bmp svg ico icns psd ai eps raw dng cr2 cr3 nef arw orf rw2 raf jxl tga", "图片", "Images"],
  ["mp4 m4v mov avi mkv webm wmv flv mpg mpeg ts m2ts 3gp rm rmvb vob", "视频", "Videos"],
  ["mp3 m4a m4b wav aif aiff flac aac ogg oga opus wma caf amr mid midi ape", "音频", "Audio"],
  ["zip rar 7z tar gz tgz bz2 tbz xz txz zst lz lzma cab jar war sit", "压缩包", "Archives"],
  ["pdf doc docx xls xlsx xlsm ppt pptx pps ppsx pages numbers key epub mobi azw3 txt md markdown rtf rtfd csv tsv odt ods odp log srt ass vtt tex", "文档", "Documents"],
  ["swift c h m mm cc cpp hpp cs java kt go rs py rb php pl lua sh bash zsh js mjs cjs jsx tsx vue css scss less html htm xml json yaml yml toml ini sql r dart scala patch diff", "代码", "Code"],
  ["app", "应用", "Apps"],
];
/** 按种类放进哪个文件夹，中文和英文的名字。 */
export function sorted(name: string): [string, string] {
  const [, zh, en] = KINDS.find(([ends]) => ends.split(" ").includes(endOf(name))) ?? ["", "其他", "Other"];
  return [zh, en];
}
