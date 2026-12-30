// 试打框里的展开。规则和 Atlas 的 expand.rs 一样，这里只在工具自己的框里演，不碰别的应用。
import type { Manner } from "./fill";
import { plain } from "./store";

export type When = "now" | "keep" | "drop";
const LETTER = /[\p{L}\p{N}]/u;
/** 英文这类用空格分词的字母和数字，汉字不算。 */
export const wordy = (c: string) => LETTER.test(c) && c < "\u2e80";

/** 刚打完 `keyword` 就给出它前面的字，和要补回来的空格或标点。 */
export function typed(text: string, keyword: string, when: When, inside: boolean): { before: string; tail: string; manner: Manner } | null {
  if (!keyword) return null;
  const wait = when !== "now" || (wordy(keyword[0]!) && !inside);
  const last = wait ? text.slice(-1) : "";
  if (wait && (!last || LETTER.test(last))) return null;
  const head = text.slice(0, text.length - last.length);
  const before = head.slice(0, Math.max(0, head.length - keyword.length));
  if (plain(head.slice(before.length)) !== plain(keyword) || (!inside && before && wordy(before.slice(-1)))) return null;
  return { before, tail: when === "drop" ? "" : last, manner: mannerOf(head.slice(before.length), keyword) };
}

/** 打的和登记的比，大小写是哪一种。和 expand.rs 的 `manner` 一样。 */
export function mannerOf(written: string, keyword: string): Manner {
  const letters = written.match(/\p{Ll}|\p{Lu}/gu) ?? [];
  const upper = (c: string) => /\p{Lu}/u.test(c);
  if (written === keyword || !letters.length || !upper(letters[0]!)) return "as";
  return letters.length > 1 && letters.every(upper) ? "upper" : "title";
}
