// 找表情：名字比关键词要紧，全对的比开头对的要紧。
export interface Emoji {
  text: string;
  zh: string;
  en: string;
  /** 空格隔开的关键词，中英文都有。 */
  words: string;
  /** 能换肤色。 */
  tones: boolean;
  group: string;
  /** 中文名字的全拼和首字母。 */
  pinyin: string;
}
function score(one: Emoji, word: string): number {
  if (one.zh === word || one.en === word || one.text === word) return 6;
  const words = ` ${one.words.toLowerCase()} `;
  if (words.includes(` ${word} `)) return 5;
  if (one.zh.startsWith(word) || one.en.startsWith(word)) return 4;
  if (one.zh.includes(word) || ` ${one.en}`.includes(` ${word}`)) return 3;
  if (words.includes(` ${word}`)) return 2;
  if (/^[a-z]{2,}$/.test(word) && ` ${one.pinyin}`.includes(` ${word}`)) return 1.5;
  return /\p{Script=Han}/u.test(word) && words.includes(word) ? 1 : 0;
}
/** 几个词都要对上。`used` 是用过几次，用得多的靠前。 */
export function search(all: Emoji[], query: string, used: Record<string, number>): Emoji[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return all;
  return all
    .map((one, i) => {
      const each = words.map((word) => score(one, word));
      return { one, i, n: each.includes(0) ? 0 : each.reduce((a, b) => a + b) / words.length + Math.min(used[one.text] ?? 0, 10) / 10 };
    })
    .filter((hit) => hit.n > 0)
    .sort((a, b) => b.n - a.n || a.i - b.i)
    .map((hit) => hit.one);
}
const PERSON = /\p{Emoji_Modifier_Base}\ufe0f?/gu;
/** 换肤色。几个人的只换一种颜色。 */
export const withTone = (text: string, tone: string) => (tone ? text.replace(PERSON, (one) => one.replace("\ufe0f", "") + tone) : text);
