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
