// 写字时的两件小事：回车接着列表，点方框打勾。只算文字怎么变，不碰界面。

/** 把 `from` 到 `to` 换成 `text`。 */
export interface Edit {
  from: number;
  to: number;
  text: string;
}
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])( +)(\[[ xX]\] +)?/;
/** `* * *` 是分隔线，不是列表。 */
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const FENCE = /^(?:\s*>)*\s*(?:[-*+]\s+)?(`{3,}|~{3,})/;

/** 一行行看是不是在代码块里。返回的函数对每一行按顺序问一次。 */
function fences() {
  let open = "";
  return (line: string): boolean => {
    const mark = FENCE.exec(line)?.[1];
    if (!mark) return open !== "";
    if (!open) open = mark;
    else if (mark[0] === open[0] && mark.length >= open.length) open = "";
    return true;
  };
}
/**
 * 用户刚打完一个字：`before` 是打之前的，`now` 是现在的，`caret` 是现在光标在哪。
 * 只在光标前多了一个换行时才管，粘贴、删除、输入法上屏都不动。不用管就是 `null`。
 */
export function onReturn(before: string, now: string, caret: number): Edit | null {
  if (now[caret - 1] !== "\n" || now.slice(0, caret - 1) + now.slice(caret) !== before) return null;
  const start = now.lastIndexOf("\n", caret - 2) + 1;
  const line = now.slice(start, caret - 1);
  const [all, space, mark, gap, box] = ITEM.exec(line) ?? [];
  if (all === undefined || RULE.test(line)) return null;
  if (!closed(now.slice(0, start))) return null;
  const rest = now.slice(caret).split("\n")[0]!;
  // 空项再回车就是不列了：连同符号和刚才的换行一起去掉
  if (!line.slice(all.length).trim() && !rest.trim()) return { from: start, to: caret, text: "" };
  const next = /^\d/.test(mark!) ? `${Number.parseInt(mark!) + 1}${mark!.at(-1)}` : mark!;
  return { from: caret, to: caret, text: `${space}${next}${gap}${box ? "[ ] " : ""}` };
}
/** 到这里为止，代码块都关上了。 */
function closed(text: string): boolean {
  const inside = fences();
  text.split("\n").forEach(inside);
  return !inside("");
}

const TASK = /^((?:\s*>)*\s*(?:(?:[-*+]|\d{1,9}[.)])\s+)+)\[([ xX])\](?=\s+\S)/;
/** 全部方框：在第几个字，勾没勾。代码块里的不算。 */
export function boxes(text: string): { at: number; on: boolean }[] {
  const inside = fences();
  const found: { at: number; on: boolean }[] = [];
  let start = 0;
  for (const line of text.split("\n")) {
    const task = inside(line) ? null : TASK.exec(line);
    if (task) found.push({ at: start + task[1]!.length + 1, on: task[2] !== " " });
    start += line.length + 1;
  }
  return found;
}
/** 第几个方框（从 0 数）勾上或去掉。`shown` 是排好的样子里每个方框勾没勾；和原文对不上就是 `null`，不乱改。 */
export function toggle(text: string, shown: boolean[], index: number, checked: boolean): string | null {
  const all = boxes(text);
  const one = all[index];
  if (!one || all.length !== shown.length || all.some((box, i) => box.on !== shown[i])) return null;
  return `${text.slice(0, one.at)}${checked ? "x" : " "}${text.slice(one.at + 1)}`;
}
