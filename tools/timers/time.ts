// 从一句话里认出多久、叫什么。
export interface Said {
  ms: number;
  name: string;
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
