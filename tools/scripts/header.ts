import { say } from "atlas-sdk";

// 读脚本开头的注释：和 Raycast 的脚本命令一样写法，拿来就能用。
export type Mode = "fullOutput" | "compact" | "silent" | "inline";
export interface Argument {
  /** `text`、`password` 或 `dropdown`。 */
  type: string;
  placeholder: string;
  optional: boolean;
  /** 先编码成能放进网址的样子。 */
  encoded: boolean;
  options: { title: string; value: string }[];
}
export interface Header {
  title: string;
  mode: Mode;
  package: string;
  description: string;
  arguments: Argument[];
  /** 运行前先问一句。 */
  confirm: boolean;
  folder: string;
  /** Atlas 自己加的：结果怎么用。 */
  output: "show" | "copy" | "replace";
}
/** 没有写标题的就用文件名。 */
export function readHeader(text: string, file: string): Header {
  const found = new Map<string, string>();
  for (const line of text.split(/\r?\n/).slice(0, 80)) {
    const part = /^\s*(?:#|\/\/|--|;|'|\*)+\s*@(raycast|atlas)\.(\w+)\s*(.*)$/.exec(line);
    if (part && !found.has(part[2]!)) found.set(part[2]!, part[3]!.trim());
  }
  const mode = found.get("mode");
  const given: Argument[] = [];
  for (const n of [1, 2, 3]) {
    const raw = found.get(`argument${n}`);
    if (!raw) break;
    try {
      const one = JSON.parse(raw) as Record<string, unknown>;
      given.push({
        type: String(one.type ?? "text"), placeholder: String(one.placeholder ?? ""), optional: one.optional === true || one.optional === "true",
        encoded: one.percentEncoded === true || one.percentEncoded === "true",
        options: (Array.isArray(one.data) ? one.data : []).map((d: { title?: unknown; value?: unknown }) => ({ title: String(d.title ?? d.value ?? ""), value: String(d.value ?? d.title ?? "") })),
      });
    } catch { break; }
  }
  const output = found.get("output");
  return {
    title: found.get("title") || file.replace(/\.[^.]*$/, "").replace(/[-_]+/g, " "),
    mode: mode === "compact" || mode === "silent" || mode === "inline" ? mode : "fullOutput",
    package: found.get("packageName") ?? "", description: found.get("description") ?? "", arguments: given, confirm: found.get("needsConfirmation") === "true", folder: found.get("currentDirectoryPath") ?? "",
    output: output === "copy" || output === "replace" ? output : "show",
  };
}
/** 去掉让终端变色的控制码。 */
// biome-ignore lint: 就是要找控制码
export const plain = (text: string) => text.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "").replace(/\u001b\][^\u0007]*\u0007/g, "");
/** 文件名变成命令编号：小写字母、数字和 `-`。中文名字用算出来的一串。 */
export function idOf(path: string): string {
  let hash = 5381;
  for (const c of path) hash = (hash * 33 + c.codePointAt(0)!) % 4294967291;
  return `run-${hash.toString(36)}`;
}
/** 名字里的数字按大小排，`2` 在 `10` 前面，和访达一样。 */
export function byName(a: string, b: string): number {
  const cut = (text: string) => text.toLowerCase().match(/\d+|\D+/g) ?? [];
  const [x, y] = [cut(a), cut(b)];
  for (let n = 0; n < Math.min(x.length, y.length); n++) {
    const [p, q] = [x[n]!, y[n]!];
    const both = /^\d/.test(p) && /^\d/.test(q);
    const order = both ? Number(p) - Number(q) : p < q ? -1 : p > q ? 1 : 0;
    if (order) return order;
  }
  return x.length - y.length;
}
/** 一个写好开头的新脚本。 */
export function fresh(title: string, windows: boolean): { file: string; text: string } {
  const one = title.replace(/\n/g, " ");
  const [top, end, show, sign] = windows ? ["", "ps1", "$env:ATLAS_SELECTION", "$env:"] : ["#!/bin/zsh\n", "sh", 'echo "$ATLAS_SELECTION"', "$"];
  const about = say(`选中的文字从标准输入传入，也保存在 ${sign}ATLAS_SELECTION 中；选中的文件保存在 ${sign}ATLAS_FILES 中，每行一个`, `Selected text arrives on standard input and in ${sign}ATLAS_SELECTION. Selected files are in ${sign}ATLAS_FILES, one per line`);
  const more = say("将上面的 show 改为 replace，输出会替换选中的文字；改为 copy，则复制输出", "Change “show” above to “replace” to replace the selected text with the output, or to “copy” to copy it");
  // Windows 自带的 PowerShell 没有 BOM 就当成本地编码，中文会乱
  const mark = windows ? "\ufeff" : "";
  return { file: `${one.replace(/[/:\\*?"<>|]/g, "-")}.${end}`, text: `${mark}${top}# @raycast.title ${one}\n# @raycast.mode fullOutput\n# @atlas.output show\n\n# ${about}\n# ${more}\n${show}\n` };
}
