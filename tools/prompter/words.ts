// 稿子里的字：哪些要念、要念多久、分成几段。和 native/Follow.swift 里的算法一样。
/** 方括号里的是给自己看的，不念。 */
const MARK = /[[【][^[\]【】\n]*[\]】]/g;
const REST = /^[[【]\s*(停|停顿|pause)\s*[\]】]$/i;
/** `[停]` 等几秒。 */
export const PAUSE = 2;

export const marksOf = (line: string) => [...line.matchAll(MARK)].map((m) => ({ from: m.index, to: m.index + m[0].length }));
/** 中文按字、外文按词，数字一位算一个。 */
export function countOf(text: string): { chars: number; words: number } {
  const plain = text.replace(MARK, " ");
  const each = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Nd}]/gu;
  return { chars: plain.match(each)?.length ?? 0, words: plain.replace(each, " ").match(/\p{L}[\p{L}\p{M}’']*/gu)?.length ?? 0 };
}
/** 念完要几秒。语速 1 是中文每分钟 240 字、英文 140 词。 */
export function secondsOf(text: string, pace: number): number {
  const { chars, words } = countOf(text);
  return ((chars / 240 + words / 140) * 60) / pace + (text.match(MARK) ?? []).filter((one) => REST.test(one)).length * PAUSE;
}
export interface Part {
  /** 从第几行开始，从 0 数。 */
  line: number;
  /** 从第几个字开始。 */
  from: number;
  /** 念到这里过了几秒。 */
  at: number;
  text: string;
}
/** 空行隔开的是一段；整份都没有空行，就一行算一段。 */
export function partsOf(text: string, pace: number): Part[] {
  const lines = text.split("\n");
  const loose = lines.some((one, n) => !one.trim() && n > 0 && lines.slice(n).some((x) => x.trim()) && lines.slice(0, n).some((x) => x.trim()));
  const parts: Part[] = [];
  let from = 0;
  let open = false;
  lines.forEach((line, n) => {
    if (!line.trim()) open = false;
    else if (!open || !loose) { parts.push({ line: n, from, at: 0, text: line }); open = true; }
    else parts.at(-1)!.text += `\n${line}`;
    from += line.length + 1;
  });
  let at = 0;
  for (const one of parts) { one.at = at; at += secondsOf(one.text, pace); }
  return parts;
}
