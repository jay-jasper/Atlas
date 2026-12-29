// 从别的软件导出的文件里读片段。只读，不改原文件。
import type { OpenedFile } from "atlas-sdk";

export interface Incoming {
  name: string;
  body: string;
  keyword: string;
  tags: string[];
  /** 只有我们自己导出的文件里有。 */
  rich?: boolean;
  pinned?: boolean;
  apps?: string[];
  cased?: boolean;
}

/** 能读的文件。 */
export const TYPES = ["json", "csv", "alfredsnippets", "yml", "yaml", "plist", "textexpander"];

const text = (value: unknown) => (typeof value === "string" ? value : "");
const titled = (name: unknown, body: string) => text(name).trim() || body.trim().split("\n")[0]!.slice(0, 60);

export function readFile(file: OpenedFile): Incoming[] {
  const found = file.inside.length ? alfred(file) : /^\s*</.test(file.text) ? lists(file.text) : /\.ya?ml$/i.test(file.name) ? espanso(file.text) : /^\s*[[{]/.test(file.text) ? raycast(file.text) : csv(file.text);
  return found.filter((one) => one.body);
}

function raycast(source: string): Incoming[] {
  const all = JSON.parse(source) as unknown;
  return (Array.isArray(all) ? all : []).filter((one) => one && typeof one === "object").map((one: Record<string, unknown>) => ({
    name: titled(one.name, text(one.text)), body: text(one.text), keyword: text(one.keyword).trim(), tags: Array.isArray(one.tags) ? one.tags.map(String) : [],
    rich: one.rich === true, pinned: one.pinned === true, apps: Array.isArray(one.apps) ? one.apps.map(String) : [], cased: one.cased === true,
  }));
}

/** 逗号分隔的表。引号里可以有逗号、换行和两个引号。 */
export function rows(source: string): string[][] {
  const all: string[][] = [[]];
  for (const [, quoted, bare, end] of source.replace(/^\ufeff/, "").matchAll(/(?:"((?:[^"]|"")*)"|([^,\r\n]*))(,|\r?\n|$)/g)) {
    all[all.length - 1]!.push(quoted?.replaceAll('""', '"') ?? bare ?? "");
    if (end === "") break;
    if (end !== ",") all.push([]);
  }
  return all.filter((row) => row.some(Boolean));
}

function csv(source: string): Incoming[] {
  const [head = [], ...body] = rows(source);
  const at = (...names: string[]) => head.findIndex((title) => names.includes(title.trim().toLowerCase()));
  const [name, content, keyword] = [at("name", "label", "title"), at("text", "content", "snippet", "body"), at("keyword", "abbreviation", "shortcut")];
  // TextExpander 的表没有标题行：缩写、内容、名字
  if (content < 0) return [head, ...body].map(([short = "", long = "", label = ""]) => ({ name: titled(label, long), body: long, keyword: short.trim(), tags: [] }));
  return body.map((row) => ({ name: titled(row[name], row[content] ?? ""), body: row[content] ?? "", keyword: (row[keyword] ?? "").trim(), tags: [] }));
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (s: string) =>
  s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex?: string, dec?: string, name?: string) =>
    hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec)) : (ENTITIES[name!] ?? all));

/** 苹果的属性列表。 */
export function plist(source: string): unknown {
  const tokens = [...source.replace(/<!--[\s\S]*?-->/g, "").matchAll(/<(\/?)(plist|dict|array|key|string|integer|real|date|data|true|false)\b[^>]*?(\/?)>([^<]*)/g)];
  let i = 0;
  const value = (): unknown => {
    const [, , tag, empty, body] = tokens[i++]!;
    if (tag === "true" || tag === "false") return tag === "true";
    if (tag === "dict" || tag === "array") {
      const list: unknown[] = [];
      const dict: Record<string, unknown> = {};
      while (!empty && i < tokens.length && !(tokens[i]![1] && tokens[i]![2] === tag)) {
        if (tag === "array") list.push(value());
        else {
          const key = decode(tokens[i]![4]!);
          i += 2; // 名字的开头和结尾
          dict[key] = value();
        }
      }
      if (!empty) i++;
      return tag === "array" ? list : dict;
    }
    if (!empty) i++;
    return tag === "integer" || tag === "real" ? Number(body) : decode(body!);
  };
  while (i < tokens.length && tokens[i]![2] === "plist") i++;
  return i < tokens.length ? value() : null;
}

/** macOS 文本替换拖出来的，和 TextExpander 的分组文件。 */
function lists(source: string): Incoming[] {
  const all = plist(source);
  if (Array.isArray(all)) return all.map((one: Record<string, unknown>) => ({ name: text(one.shortcut), body: text(one.phrase), keyword: text(one.shortcut), tags: [] }));
  const group = all as { snippetsTE2?: Record<string, unknown>[]; groupInfo?: { groupName?: string } } | null;
  const tag = text(group?.groupInfo?.groupName);
  return (group?.snippetsTE2 ?? []).map((one) => ({
    name: titled(one.label, text(one.plainText)), body: teVariables(text(one.plainText)), keyword: text(one.abbreviation), tags: tag ? [tag] : [],
  }));
}

/** TextExpander 的 `%` 变量里，两边都有的换过来。 */
const teVariables = (body: string) =>
  body.replaceAll("%clipboard", "{clipboard}").replaceAll("%|", "{cursor}").replace(/%Y-%m-%d/g, '{date format="yyyy-MM-dd"}').replace(/%H:%M/g, '{time format="HH:mm"}');

function alfred({ name, inside }: OpenedFile): Incoming[] {
  const info = inside.find((f) => f.name.endsWith("info.plist"));
  const around = (info ? plist(info.text) : {}) as { snippetkeywordprefix?: string; snippetkeywordsuffix?: string } | null;
  const tag = name.replace(/\.alfredsnippets$/i, "");
  return inside.filter((f) => f.name.endsWith(".json")).flatMap((f) => {
    const one = (JSON.parse(f.text) as { alfredsnippet?: Record<string, unknown> }).alfredsnippet;
    if (!one) return [];
    const body = text(one.snippet).replaceAll("{random:UUID}", "{uuid}").replace(/\{(date|time|datetime):(short|medium|long|full)\}/g, "{$1}");
    const keyword = text(one.keyword) && one.dontautoexpand !== true ? `${around?.snippetkeywordprefix ?? ""}${text(one.keyword)}${around?.snippetkeywordsuffix ?? ""}` : "";
    return [{ name: titled(one.name, body), body, keyword, tags: [tag] }];
  });
}

/**
 * Espanso 的 `matches`。只认它常见的几种写法：`trigger`、`triggers`、`label`、`replace`。
 * shortcut: 不是完整的 YAML；有人导不进来时再换成现成的库。
 */
function espanso(source: string): Incoming[] {
  const lines = source.split(/\r?\n/);
  const scalar = (raw: string) => {
    const value = raw.trim();
    if (value.startsWith('"')) return JSON.parse(value.slice(0, value.lastIndexOf('"') + 1)) as string;
    if (value.startsWith("'")) return value.slice(1, value.lastIndexOf("'")).replaceAll("''", "'");
    return value.replace(/\s+#.*$/, "");
  };
  const found: Incoming[] = [];
  let one: { trigger?: string; label?: string; replace?: string } | undefined;
  const done = () => {
    if (one?.trigger && one.replace) found.push({ name: titled(one.label, one.replace), body: one.replace.replaceAll("$|$", "{cursor}"), keyword: one.trigger, tags: [] });
  };
  for (let i = 0; i < lines.length; i++) {
    const [, indent, dash, key, rest] = /^(\s*)(- )?(triggers?|label|replace):\s*(.*)$/.exec(lines[i]!) ?? [];
    if (dash) {
      done();
      one = {};
    }
    if (!key || !one) continue;
    if (key === "triggers") one.trigger = scalar(rest!.replace(/^\[/, "").split(/,|\]/)[0]!);
    else if (key === "trigger") one.trigger = scalar(rest!);
    else if (key === "label") one.label = scalar(rest!);
    else if (/^[|>][+-]?$/.test(rest!.trim())) {
      const base = indent!.length + (dash ? 2 : 0);
      const block: string[] = [];
      while (i + 1 < lines.length && (!lines[i + 1]!.trim() || lines[i + 1]!.search(/\S/) > base)) block.push(lines[++i]!);
      const deep = Math.min(...block.filter((l) => l.trim()).map((l) => l.search(/\S/)));
      one.replace = block.map((l) => l.slice(deep)).join(rest!.trim().startsWith(">") ? " " : "\n").trimEnd();
    } else one.replace = scalar(rest!);
  }
  done();
  return found;
}
