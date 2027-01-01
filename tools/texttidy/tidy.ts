// 整理文字。每种都是纯函数，结果和原文一样就不列出来。
export interface Way {
  id: string;
  zh: string;
  en: string;
  run: (text: string) => string;
}
const lines = (text: string) => text.split(/\r\n|\r|\n/);
const each = (change: (line: string) => string) => (text: string) => lines(text).map(change).join("\n");
const collator = new Intl.Collator(undefined, { numeric: true });

/** 拆成单词：认得驼峰、下划线、短横线、空格和点。 */
export const wordsOf = (line: string) =>
  line.replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, "$1 $2").replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, "$1 $2").split(/[\s_\-./]+/).filter(Boolean);
const upFirst = (word: string) => word.slice(0, 1).toUpperCase() + word.slice(1).toLowerCase();
const named = (join: string, change: (word: string, i: number) => string) =>
  each((line) => line.slice(0, line.length - line.trimStart().length) + wordsOf(line).map(change).join(join));

/** 中文和英文、数字之间空一格。 */
export const space = (text: string) => text.replace(/([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])([A-Za-z0-9])/gu, "$1 $2").replace(/([A-Za-z0-9%])([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])/gu, "$1 $2");
const HALF: Record<string, string> = { "，": ",", "。": ".", "；": ";", "：": ":", "？": "?", "！": "!", "（": "(", "）": ")", "【": "[", "】": "]", "“": '"', "”": '"', "‘": "'", "’": "'", "　": " " };
const toHalf = (text: string) => text.replace(/[\uff01-\uff5e]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[，。；：？！（）【】“”‘’　]/g, (c) => HALF[c] ?? c);

export const WAYS: Way[] = [
  { id: "upper", zh: "全部大写", en: "UPPERCASE", run: (t) => t.toUpperCase() },
  { id: "lower", zh: "全部小写", en: "lowercase", run: (t) => t.toLowerCase() },
  { id: "title", zh: "每个词首字母大写", en: "Title Case", run: (t) => t.replace(/\p{L}[\p{L}\p{N}'’]*/gu, upFirst) },
  { id: "camel", zh: "驼峰", en: "camelCase", run: named("", (w, i) => (i ? upFirst(w) : w.toLowerCase())) },
  { id: "pascal", zh: "首字母大写驼峰", en: "PascalCase", run: named("", upFirst) },
  { id: "snake", zh: "下划线", en: "snake_case", run: named("_", (w) => w.toLowerCase()) },
  { id: "constant", zh: "大写下划线", en: "CONSTANT_CASE", run: named("_", (w) => w.toUpperCase()) },
  { id: "kebab", zh: "短横线", en: "kebab-case", run: named("-", (w) => w.toLowerCase()) },
  { id: "sort", zh: "按行排序", en: "Sort lines", run: (t) => lines(t).sort(collator.compare).join("\n") },
  { id: "reverse", zh: "反转行的顺序", en: "Reverse lines", run: (t) => lines(t).reverse().join("\n") },
  { id: "unique", zh: "删除重复行", en: "Remove duplicate lines", run: (t) => [...new Set(lines(t))].join("\n") },
  { id: "blank", zh: "删除空行", en: "Remove blank lines", run: (t) => lines(t).filter((l) => l.trim()).join("\n") },
  { id: "trim", zh: "删除行首和行尾的空格", en: "Trim each line", run: each((l) => l.trim()) },
  { id: "one", zh: "合并为一行", en: "Join into one line", run: (t) => lines(t).map((l) => l.trim()).filter(Boolean).reduce((all, l) => (/[\p{Script=Han}\u3000-\u303f\uff00-\uffef]$/u.test(all) && /^[\p{Script=Han}\u3000-\u303f\uff00-\uffef]/u.test(l) ? all + l : all ? `${all} ${l}` : l), "") },
  { id: "space", zh: "在中英文之间添加空格", en: "Add spaces between Chinese and English", run: space },
  { id: "half", zh: "全角转半角", en: "Full-width to half-width", run: toHalf },
  { id: "number", zh: "为每行添加编号", en: "Number the lines", run: (t) => lines(t).map((l, i) => `${i + 1}. ${l}`).join("\n") },
  { id: "plain", zh: "删除不可见字符", en: "Remove invisible characters", run: (t) => t.replace(/[\u200b\u200e\u200f\u2060\ufeff\u00ad]/g, "").replace(/\u00a0/g, " ") },
];

/** 有用的才列：改完和原文不一样，两种结果一样的只列第一种。 */
export function tidy(text: string): { way: Way; out: string }[] {
  const seen = new Set([text]);
  return WAYS.flatMap((way) => {
    // 命名风格只对像名字的短行有用
    if (["camel", "pascal", "snake", "constant", "kebab"].includes(way.id) && lines(text).some((l) => l.length > 80 || /[^\p{L}\p{N}\s_\-./]/u.test(l))) return [];
    const out = way.run(text);
    if (seen.has(out)) return [];
    seen.add(out);
    return [{ way, out }];
  });
}

export interface Count {
  characters: number;
  /** 汉字一个算一个，英文一串算一个。 */
  words: number;
  lines: number;
}
export function count(text: string): Count {
  const han = text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu)?.length ?? 0;
  const others = text.match(/[\p{L}\p{N}](?:[\p{L}\p{N}'’_-]*)/gu)?.flatMap((w) => w.split(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/u).filter(Boolean)).length ?? 0;
  return { characters: [...text].length, words: han + others, lines: text ? lines(text).length : 0 };
}
