// 从一句话里认出多久、到几点、叫什么。
import { untilOf } from "../shared/until";

export interface Said {
  ms: number;
  name: string;
}
/** 到几点。写了“到”“点”“am”的一定是；只写 18:30 这样的，两种都可能。 */
const CLOCK = /(到|until\s*|at\s*|@)?\s*((?:下午|晚上|上午|早上)?\s*(?:\d{1,2}:\d{2}(?!:?\d)|\d{1,2}\s*点(?:\s*(?:半|\d{1,2})\s*分?)?|\d{1,2}(?=\s*[ap]m))\s*(?:[ap]m\b)?)/i;
/** 认出来的几种意思，第一个是最像的。`until` 是到几点，不写就是多久。 */
export function readTimes(typed: string, now: number): (Said & { until?: number })[] {
  const text = typed.replace(/：/g, ":").replace(/[零〇一二两三四五六七八九十]{1,3}(?=\s*点)/g, (word) => String(chinese(word)));
  const long = readTime(typed);
  const found = CLOCK.exec(text);
  const until = found && untilOf(found[2]!, now);
  if (!found || !until) return long ? [long] : [];
  const name = `${text.slice(0, found.index)} ${text.slice(found.index + found[0].length)}`.replace(/\s+/g, " ").replace(/^[\s,，。-]+|[\s,，。-]+$/g, "");
  const at = { ms: until - now, name, until };
  if (found[1] || /点|[ap]m|午|上/i.test(found[2]!)) return [at];
  // 13:00 以后更像几点，5:30 更像五分半
  return !long ? [at] : Number.parseInt(found[2]!, 10) > 12 ? [at, long] : [long, at];
}
const DIGITS = "零一二三四五六七八九";
/** 一到九十九。 */
function chinese(text: string): number {
  const [tens, ones] = text.replaceAll("两", "二").replaceAll("〇", "零").split("十") as [string, string?];
  const digit = (c: string) => Math.max(0, DIGITS.indexOf(c));
  return ones === undefined ? digit(tens) : (tens ? digit(tens) : 1) * 10 + digit(ones);
}
const UNIT = "(小时|钟头|分钟|分|秒钟|秒|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)(?![a-z])";
const MS = (unit: string) => (/^(小时|钟头|h)/i.test(unit) ? 3_600_000 : /^(分|m)/i.test(unit) ? 60_000 : 1000);
const MOST = 7 * 86_400_000;

/** 只写一个数就当分钟；认不出是 `null`。 */
export function readTime(typed: string): Said | null {
  const text = typed
    .replace(/一刻钟/g, "15分钟")
    .replace(/[零〇一二两三四五六七八九十]{1,3}(?=\s*(个?半?\s*(小时|钟头)|分|秒))/g, (word) => String(chinese(word)))
    .replace(/(\d+)\s*个半\s*(小时|钟头)/g, "$1.5小时").replace(/(\d+)\s*(小时|钟头|分)钟?半/g, "$1.5$2")
    .replace(/半\s*个?\s*(小时|钟头|分)/g, "0.5$1")
    .replace(/(\d)\s*个\s*(?=小时|钟头)/g, "$1");
  let ms = 0;
  let from = -1;
  let to = 0;
  const clock = /(?<![\d:])(\d{1,2}):([0-5]\d)(?::([0-5]\d))?(?![\d:])/.exec(text);
  if (clock) {
    const [a, b, c] = [Number(clock[1]), Number(clock[2]), clock[3]];
    ms = c === undefined ? (a * 60 + b) * 1000 : (a * 3600 + b * 60 + Number(c)) * 1000;
    [from, to] = [clock.index, clock.index + clock[0].length];
  } else {
    // 挨着写的算一起，例如 1 小时 30 分；后面名字里的“跑 100m”不算
    const part = new RegExp(`(\\d+(?:\\.\\d+)?)\\s*${UNIT}`, "gi");
    for (let found = part.exec(text); found; found = part.exec(text)) {
      if (from >= 0 && !/^[\s零又]*$/.test(text.slice(to, found.index))) break;
      if (from < 0) from = found.index;
      to = found.index + found[0].length;
      ms += Number(found[1]) * MS(found[2]!);
    }
  }
  if (from < 0) {
    const bare = /^\s*(\d+(?:\.\d+)?)(?=\s|$)/.exec(text);
    if (!bare) return null;
    [ms, from, to] = [Number(bare[1]) * 60_000, 0, bare[0].length];
  }
  if (ms < 1000 || ms > MOST) return null;
  const rest = `${text.slice(0, from).replace(/\b(in|for)\s*$/i, "")} ${text.slice(to).replace(/^\s*(之?后|以后)/, "")}`;
  return { ms, name: rest.replace(/\s+/g, " ").replace(/^[\s,，。:：-]+|[\s,，。:：-]+$/g, "") };
}

/** 按住图标往下拖了多远是多少分钟：近处一分钟一格，越远一格越大，最多 8 小时。 */
export function dragged(down: number): number {
  let [from, sum] = [6, 0];
  for (const [until, points, each] of [[300, 10, 1], [516, 12, 5], [936, 15, 15]] as const) {
    if (down <= from) break;
    sum += Math.floor((Math.min(down, until + 6) - from) / points) * each;
    from = until + 6;
  }
  return Math.min(sum, 480);
}
