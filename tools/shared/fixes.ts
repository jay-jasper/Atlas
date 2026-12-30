// 听错的词固定改成对的，不靠模型。语音输入、转写、会议记录用同一套规则；工具之间读不到对方的数据，词表各存各的。
export interface Fix {
  /** 听成了什么。 */
  from: string;
  /** 该是什么。 */
  to: string;
}

const keyOf = (word: string) => word.trim().replace(/\s+/g, " ").toLowerCase();
/** 有空格隔开的文字要整个词对上，不然 `cat` 会改到 `category`；汉字没有空格，挨着也算。 */
const LETTER = "[\\p{Script=Latin}\\p{Script=Greek}\\p{Script=Cyrillic}\\p{N}]";
const edge = new RegExp(LETTER, "u");
function patternOf(word: string): string {
  const all = [...word];
  const body = word.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&").replace(/ /g, "\\s+");
  return `${edge.test(all[0]!) ? `(?<!${LETTER})` : ""}${body}${edge.test(all.at(-1)!) ? `(?!${LETTER})` : ""}`;
}

/**
 * 长的先改，改好的不再改第二遍，英文不分大小写。
 * 一段一段给，找的时候当成连着的：听错的词正好断在两条字幕中间也认得，改好的字归开头那一段，别的段不动。
 */
export function fixer(fixes: Fix[]): (parts: string[]) => string[] {
  const all = new Map(fixes.filter((one) => keyOf(one.from) && one.to.trim()).map((one) => [keyOf(one.from), one.to.trim()]));
  if (!all.size) return (parts) => parts;
  const find = new RegExp([...all.keys()].sort((a, b) => b.length - a.length).map(patternOf).join("|"), "giu");
  return (parts) => {
    const whole = parts.join("");
    const out = parts.map(() => "");
    let n = 0;
    let end = parts[0]?.length ?? 0;
    /** `at` 这个字在第几段。 */
    const reach = (at: number) => { while (at >= end && n < parts.length - 1) end += parts[++n]!.length; };
    const copy = (from: number, to: number) => {
      for (let at = from; at < to; ) {
        reach(at);
        const stop = Math.min(to, end);
        out[n] += whole.slice(at, stop);
        at = stop;
      }
    };
    let done = 0;
    for (const found of whole.matchAll(find)) {
      copy(done, found.index);
      reach(found.index);
      out[n] += all.get(keyOf(found[0])) ?? found[0];
      done = found.index + found[0].length;
    }
    copy(done, whole.length);
    return out;
  };
}
export const fixed = (text: string, fixes: Fix[]) => fixer(fixes)([text])[0]!;

/** 加一条；同一个词以前写过就换掉。 */
export const withFix = (fixes: Fix[], one: Fix): Fix[] => [...fixes.filter((old) => keyOf(old.from) !== keyOf(one.from)), { from: one.from.trim(), to: one.to.trim() }];
/** 整张表写成文字，一行一个，拿去别的工具里贴。 */
export const tableText = (fixes: Fix[]) => fixes.map((one) => `${one.from} = ${one.to}`).join("\n");
/** 读回来。少一半的那几行放在 `bad` 里，不悄悄丢掉。 */
export function tableOf(text: string): { fixes: Fix[]; bad: string[] } {
  let fixes: Fix[] = [];
  const bad: string[] = [];
  for (const line of text.split(/\r?\n/).filter((one) => one.trim())) {
    const [, from = "", to = ""] = /^(.+?)\s*[=＝\t]\s*(.+)$/.exec(line.trim()) ?? [];
    if (from.trim() && to.trim()) fixes = withFix(fixes, { from, to });
    else bad.push(line.trim());
  }
  return { fixes, bad };
}
