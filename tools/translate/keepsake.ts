// 收藏存成文件：给 Anki 的文字文件和 CSV 表格。都是纯函数。
import type { Entry } from "./history";

type Kept = Pick<Entry, "text" | "made" | "source" | "target">;
/** 一格。里面有分隔符、引号、换行的整格括起来，引号写两遍；`#` 开头的也括，不然 Anki 当成注释跳过。 */
function cell(value: string, by: string): string {
  const text = value.replace(/\r\n?/g, "\n");
  return text.includes(by) || /["\n]|^#/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
/**
 * 正面原文，背面译文。开头两行告诉 Anki 用制表符分、里面不是网页代码，这样 `<b>` 照样是字，换行也留着。
 * Anki 拿正面认卡片，同一句翻成几种语言的要并成一张，不然后一张盖掉前一张。
 */
export function ankiOf(entries: Kept[]): string {
  const cards = new Map<string, string[]>();
  for (const { text, made } of entries) {
    const front = text.trim();
    const backs = cards.get(front) ?? [];
    if (!backs.includes(made)) backs.push(made);
    cards.set(front, backs);
  }
  return ["#separator:tab", "#html:false", ...[...cards].map(([front, backs]) => `${cell(front, "\t")}\t${cell(backs.join("\n\n"), "\t")}`), ""].join("\n");
}
/** 开头那个看不见的记号是给 Excel 的，没有它中文会变成乱码。 */
export const csvOf = (entries: Kept[], heads: string[]) =>
  `\ufeff${[heads, ...entries.map((one) => [one.text, one.made, one.source, one.target])].map((row) => row.map((value) => cell(value, ",")).join(",")).join("\r\n")}\r\n`;
