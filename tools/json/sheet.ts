// 表格界面用的几样小东西。读表、筛选、导出都是开发包的 `table` 在做。
import { AtlasError, say, type TableFilter } from "atlas-sdk";

/** 筛选能怎么比，`bare` 的不用写比什么。 */
export const HOWS: { value: TableFilter["how"]; title: () => string; bare?: boolean }[] = [
  { value: "has", title: () => say("包含", "contains") }, { value: "hasnt", title: () => say("不包含", "doesn’t contain") },
  { value: "is", title: () => say("等于", "is") }, { value: "isnt", title: () => say("不等于", "isn’t") },
  { value: "over", title: () => say("大于", "is over") }, { value: "under", title: () => say("小于", "is under") },
  { value: "empty", title: () => say("为空", "is empty"), bare: true }, { value: "filled", title: () => say("不为空", "isn’t empty"), bare: true },
];

/** 打不开的原因。开发包说的是通用的一句，这几样换成看表格时更清楚的。 */
export function whyNot(error: unknown): string {
  if (error instanceof AtlasError) {
    const { code, detail } = error;
    if (code === "limit") return say("文件过大，最大支持 300 MB", "This file is too large. The most it can open is 300 MB");
    if (detail === "table.excel" || detail === "notText") return say("不支持此类文件。支持 CSV、TSV 和 JSON，Excel 表格请先另存为 CSV", "This kind of file isn’t supported. Use CSV, TSV or JSON. Save Excel sheets as CSV first");
    if (detail === "table.shape") return say("此 JSON 无法显示为表格，且内容过大，无法按层级显示", "This JSON isn’t a list, and it’s too big to show as a tree");
    const line = /^line (\d+)$/.exec(detail)?.[1];
    if (line) return say(`第 ${line} 行附近有错误，不是有效的 JSON`, `There’s a mistake near line ${line}, so this isn’t valid JSON`);
  }
  return (error as Error).message;
}

const wide = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/g;
/** 大约多宽，按 13 号字。 */
const spanOf = (text: string) => text.length * 7.4 + (text.match(wide)?.length ?? 0) * 5.8;
/** 照标题和头几行定列宽，太长的截住，用户能自己拖。 */
export const widthOf = (name: string, rows: string[][], at: number) => Math.round(Math.min(320, Math.max(64, spanOf(name) + 52, ...rows.slice(0, 100).map((row) => spanOf(row[at] ?? "") + 32))));

/** 粘贴的一段像不像表格：头几行用同一种分隔符切出来一样多。真正怎么切由 `table.open` 定。 */
export function looksTable(text: string): boolean {
  if (/^\s*[[{"]/.test(text) && !/^\s*"[^"\n]*"\s*[,;\t|]/.test(text)) return false;
  const lines = text.split(/\r?\n/).filter((line) => line.trim()).slice(0, 5);
  if (lines.length < 2) return false;
  return ["\t", ",", ";", "|"].some((mark) => {
    const [first, ...rest] = lines.map((line) => line.replace(/"[^"]*"/g, "").split(mark).length);
    return first! > 1 && rest.every((count) => count === first);
  });
}
