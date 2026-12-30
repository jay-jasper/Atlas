// 在 Claude Code 的设置里加、去掉状态行。只动那一处，别的一个字符都不变，去掉后和原来一模一样。
export interface Edit {
  text: string;
  /** 给用户看会改哪几行。 */
  minus: string[];
  plus: string[];
}
export type Now = "none" | "ours" | "theirs" | "odd";

interface Member { key: string; from: number; value: number; to: number }
/** 一个对象里每一项在哪：`from` 是名字开头，`value` 到 `to` 是值。`at` 是 `{` 的位置，文字要已经能读懂。 */
function members(text: string, at: number): Member[] {
  const blank = (i: number) => { while (/\s/.test(text[i] ?? "")) i++; return i; };
  const word = (i: number) => { for (i++; text[i] !== '"'; i++) if (text[i] === "\\") i++; return i + 1; };
  const all: Member[] = [];
  let i = blank(at + 1);
  while (text[i] === '"') {
    const from = i;
    const end = word(i);
    const value = blank(blank(end) + 1);
    let deep = 0;
    for (i = value; ; ) {
      const c = text[i]!;
      if (c === '"') { i = word(i); if (!deep) break; continue; }
      if (!deep && /[,}\s]/.test(c)) break; // 数字、true、null 到头了
      if (c === "{" || c === "[") deep++;
      if (c === "}" || c === "]") deep--;
      i++;
      if (!deep && (c === "}" || c === "]")) break;
    }
    all.push({ key: JSON.parse(text.slice(from, end)) as string, from, value, to: i });
    i = blank(i);
    if (text[i] === ",") i = blank(i + 1);
  }
  return all;
}
const quote = (text: string) => `'${text.replace(/'/g, "'\\''")}'`;
const start = (text: string) => text.indexOf("{");
function read(text: string): { statusLine?: { type?: unknown; command?: unknown }; disableAllHooks?: unknown } {
  const all: unknown = text.trim() ? JSON.parse(text) : {};
  if (typeof all !== "object" || all === null || Array.isArray(all)) throw new Error("unexpected settings");
  return all;
}
/** 用户原来的命令；没有是空的。 */
function original(command: string, script: string): string {
  const rest = command.slice(quote(script).length).trim();
  return rest ? rest.slice(1, -1).replace(/'\\''/g, "'") : "";
}
export function lineOf(text: string, script: string): Now {
  const { statusLine: line } = read(text);
  if (line === undefined) return "none";
  if (typeof line !== "object" || line === null || typeof line.command !== "string" || !line.command.trim()) return "odd";
  return line.command.startsWith(quote(script)) ? "ours" : "theirs";
}
/** 钩子全关了的，状态行也不会跑。 */
export const blocked = (text: string) => read(text).disableAllHooks === true;

function command(text: string): Member {
  const line = members(text, start(text)).find((m) => m.key === "statusLine")!;
  return members(text, line.value).find((m) => m.key === "command")!;
}
const swap = (text: string, at: Member, next: string): Edit => {
  const now = `"command": ${JSON.stringify(next)}`;
  return { text: text.slice(0, at.value) + JSON.stringify(next) + text.slice(at.to), minus: [text.slice(at.from, at.to)], plus: [now] };
};
/** 接上。已有状态行的只换命令那一项：我们的脚本先记数字，再把同样的内容交给原来的命令。 */
export function connect(text: string, script: string): Edit {
  const now = lineOf(text, script);
  if (now === "ours") return { text, minus: [], plus: [] };
  if (now === "odd") throw new Error("odd");
  if (now === "theirs") {
    const at = command(text);
    return swap(text, at, `${quote(script)} ${quote(JSON.parse(text.slice(at.value, at.to)) as string)}`);
  }
  const line = { type: "command", command: quote(script) };
  if (!text.trim()) text = "{}\n";
  const at = start(text) + 1;
  const [first] = members(text, at - 1);
  const gap = first ? text.slice(at, first.from) : "\n  ";
  const indent = /\n([ \t]*)$/.exec(gap)?.[1];
  // 原来全写在一行的，也写在一行
  const added = `"statusLine": ${indent === undefined ? JSON.stringify(line) : JSON.stringify(line, null, indent || "  ").replace(/\n/g, `\n${indent}`)}`;
  return { text: `${text.slice(0, at)}${gap}${added}${first ? "," : gap.includes("\n") && !/^\s*\n/.test(text.slice(at)) ? "\n" : ""}${text.slice(at)}`, minus: [], plus: `${indent ?? ""}${added}${first ? "," : ""}`.split("\n") };
}
/** 去掉。不是我们的就不动；后来自己换掉的也不动。 */
export function disconnect(text: string, script: string): Edit {
  if (lineOf(text, script) !== "ours") return { text, minus: [], plus: [] };
  const at = command(text);
  const old = original(JSON.parse(text.slice(at.value, at.to)) as string, script);
  if (old) return swap(text, at, old);
  const all = members(text, start(text));
  const n = all.findIndex((m) => m.key === "statusLine");
  const [line, after, before] = [all[n]!, all[n + 1], all[n - 1]];
  const minus = text.slice(line.from, line.to).split("\n");
  if (after) return { text: text.slice(0, line.from) + text.slice(after.from), minus, plus: [] };
  if (before) return { text: text.slice(0, before.to) + text.slice(line.to), minus, plus: [] };
  return { text: `${text.slice(0, start(text))}{}${text.slice(text.lastIndexOf("}") + 1)}`, minus, plus: [] };
}
