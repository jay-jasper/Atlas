// 语言列表怎么排、怎么搜。都是纯函数。
import { LANGUAGES } from "../shared/languages";

export type Language = (typeof LANGUAGES)[number];
/** 列表里写的是它自己的名字，不认识那种字的人用这些找：中文名、拼音、首字母、英文名。 */
const NAMES: Record<string, string> = {
  "zh-Hans": "中文 汉语 简中 zhongwen jianti jt zw chinese simplified", "zh-Hant": "中文 汉语 繁体 繁中 zhongwen fanti ft zw chinese traditional", en: "英语 英文 yingyu yingwen yy yw", ja: "日语 日文 riyu riwen ry rw japanese", ko: "韩语 韩文 朝鲜语 hanyu hanwen hy hw korean",
  fr: "法语 法文 fayu fawen fy french", de: "德语 德文 deyu dewen dy german", es: "西班牙语 西语 xibanyayu xiyu xbyy xy spanish", pt: "葡萄牙语 葡语 putaoyayu puyu ptyy py portuguese", it: "意大利语 意语 yidaliyu ydly italian", ru: "俄语 俄文 eyu ewen ey russian",
  ar: "阿拉伯语 alaboyu alby arabic", nl: "荷兰语 helanyu hly dutch", pl: "波兰语 bolanyu bly polish", tr: "土耳其语 tuerqiyu teqy turkish", uk: "乌克兰语 wukelanyu wkly ukrainian", id: "印尼语 印度尼西亚语 yinniyu yny indonesian", th: "泰语 泰文 taiyu ty thai", vi: "越南语 yuenanyu yny vietnamese", hi: "印地语 yindiyu ydy hindi",
};
/** 记几种。两列排，正好三行。 */
export const MOST = 6;

/** 刚用过这几种，新的在前。没认出来的是空的，不算。 */
export const touched = (recent: string[], now: string[]) => [...new Set([...now.filter(Boolean), ...recent])].slice(0, MOST);
/** 排在最上面的几种：用过的，不够再补平时互译的两种。先后照原来的表，不然每翻一次就换位置，手记不住。 */
export function usualOf(recent: string[], mine: string, other: string): Language[] {
  const ids = touched([mine, other], recent);
  return LANGUAGES.filter((one) => ids.includes(one.value));
}
/** 常用的排前，别的照旧，一种只出现一次。 */
export const sorted = (usual: Language[]) => [...usual, ...LANGUAGES.filter((one) => !usual.some((had) => had.value === one.value))];

/** 带声调、重音的字母当成不带的，`espanol` 也找得到。 */
const plain = (text: string) => text.normalize("NFD").replace(/\p{Mn}/gu, "").toLowerCase();
/** 每个词都要对上。整个编号对上的最前，开头对上的其次。 */
export function search(all: Language[], text: string): Language[] {
  const words = plain(text).split(/\s+/).filter(Boolean);
  if (!words.length) return all;
  const score = (one: Language) => {
    const names = plain(`${one.title} ${NAMES[one.value] ?? ""}`);
    const heads = [...names.split(" "), one.value.toLowerCase()];
    if (words.length === 1 && words[0] === one.value.toLowerCase()) return 3;
    if (words.every((word) => heads.some((head) => head.startsWith(word)))) return 2;
    // 字母只认开头：好多拼音都带 yu，中间也算就等于没搜
    return words.every((word) => (/^[a-z]/.test(word) ? heads.some((head) => head.startsWith(word)) : names.includes(word))) ? 1 : 0;
  };
  return all.map((one) => ({ one, at: score(one) })).filter(({ at }) => at).sort((a, b) => b.at - a.at).map(({ one }) => one);
}
