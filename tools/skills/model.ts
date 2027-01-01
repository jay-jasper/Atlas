// 把几处同名的并成一行，算出每一格、哪份算数、哪些要看一眼、和上次比变了什么。不碰界面。
import { say } from "atlas-sdk";

export type Agent = "claude" | "codex" | "cursor";
export const AGENTS: Agent[] = ["claude", "codex", "cursor"];
export const agentName = (agent: Agent) => ({ claude: "Claude Code", codex: "Codex", cursor: "Grok Build" })[agent];

export interface Hit { file: string; line: number; text: string }
export interface Place {
  path: string;
  scope: "user" | "synced" | "admin" | "plugin" | "project" | "extra";
  /** 哪个项目，或者哪个另外的配置文件夹。 */
  root: string | null;
  plugin: string | null;
  commands: boolean;
  readers: Partial<Record<Agent, "own" | "shared" | "maybe">>;
}
export interface Spot { place: number; path: string; link: boolean; deep: boolean; off: Agent[]; offIn: { agent: Agent; root: string }[]; limited: string | null }
export interface Copy {
  key: string;
  name: string;
  folder: string;
  page: string | null;
  command: boolean;
  about: string;
  when: string;
  tools: string[];
  manual: boolean;
  print: string;
  files: number;
  partial: boolean;
  marks: ({ id: string } & Hit)[];
  broken: "link" | "empty" | null;
  /** 是快捷方式，指到了用户没让 Atlas 看的地方：那里的位置。 */
  away: string | null;
  target: string | null;
  spots: Spot[];
}
export interface Server {
  name: string;
  agent: Agent;
  scope: "user" | "local" | "project" | "plugin" | "extra";
  root: string | null;
  file: string;
  program: string | null;
  host: string | null;
  args: number;
  literal: ("env" | "headers" | "args" | "url")[];
  state: "on" | "off" | "unknown";
  offIn: string[];
  untyped: boolean;
}
export interface Scan { agents: Agent[]; places: Place[]; copies: Copy[]; servers: Server[]; problems: { path: string; line: number | null }[]; lost: string[]; /** 连到了用户没让看的地方，里面的都没算。 */ blocked: string[]; home: string }

/** `bad` 坏了，`care` 当心，`note` 留意。 */
export type Level = "bad" | "care" | "note";
export interface Mark { id: string; level: Level; hits: Hit[]; count?: number }
export type Cell = "own" | "shared" | "maybe" | "off" | "broken" | "none" | "on" | "unknown" | "wrong";
export type Column = Agent | "shared";
export interface Row {
  id: string;
  kind: "skill" | "server";
  name: string;
  copies: Copy[];
  servers: Server[];
  marks: Mark[];
  cells: Record<Column, Cell>;
  /** 同样的内容放了几份；一份就是 1。 */
  same: number;
  about: string;
}

const LEVELS: Record<string, Level> = { link: "bad", empty: "bad", header: "bad", untyped: "bad", tools: "care", runs: "care", hooks: "care", fetch: "care", hidden: "care", comment: "care", literal: "care", new: "note", changed: "note", gone: "note", away: "note", differ: "note", deep: "note", noabout: "note", longabout: "note" };
/** 只有 Claude 认的写法，它读不到的就不用提。 */
const CLAUDES = ["tools", "runs", "hooks", "longabout"];
const ORDER = Object.keys(LEVELS);

/** 上次看到的样子。只有名字、位置和指纹。 */
export interface Seen { roots: string[]; items: Record<string, { name: string; print: string; root: string; kind: Row["kind"]; file: string }> }
/** 用户说“知道了”的；内容变了就不算了。 */
export type Quiet = Record<string, { print: string; ids: string[] }>;

// 插件更新时会换个文件夹，按位置记的话每次都成了“没了”和“新的”
const keyOf = (scan: Scan, copy: Copy) => {
  const { plugin, commands } = scan.places[copy.spots[0]!.place]!;
  return plugin ? `plugin ${plugin} ${commands ? "command " : ""}${copy.folder}` : copy.key;
};
const serverKey = (one: Server) => (one.scope === "plugin" ? `mcp plugin ${one.name}` : ["mcp", one.agent, one.scope, one.root ?? "", one.file, one.name].join(" "));
const serverPrint = (one: Server) => [one.program ?? "", one.host ?? "", one.args, one.literal.join()].join(" ");

export function itemsOf(scan: Scan): Seen["items"] {
  const all: Seen["items"] = {};
  for (const copy of scan.copies) all[keyOf(scan, copy)] = { name: copy.name, print: copy.print, root: scan.places[copy.spots[0]!.place]!.root ?? "", kind: "skill", file: copy.key };
  for (const one of scan.servers) all[serverKey(one)] = { name: one.name, print: serverPrint(one), root: one.root ?? "", kind: "server", file: one.file };
  return all;
}
const rootsOf = (scan: Scan) => ["", ...new Set([...scan.places.map((place) => place.root), ...scan.servers.map((one) => one.root)].filter((root): root is string => root !== null))];
/** 和上次比。刚加进来的项目，里面的不算新的；文件夹暂时不在、文件读不懂，也不算没了。 */
export function changes(scan: Scan, seen: Seen | null): Record<string, "new" | "changed" | "gone"> {
  const out: Record<string, "new" | "changed" | "gone"> = {};
  if (!seen) return out;
  const now = itemsOf(scan);
  const roots = rootsOf(scan);
  for (const [key, one] of Object.entries(now)) {
    const old = seen.items[key];
    if (old ? old.print !== one.print : seen.roots.includes(one.root)) out[key] = old ? "changed" : "new";
  }
  for (const [key, one] of Object.entries(seen.items)) if (!now[key] && roots.includes(one.root) && !scan.problems.some((p) => p.path === one.file)) out[key] = "gone";
  return out;
}
/** 记成看过了。`keys` 不写就是全部；没见过的项目总是一起记下。 */
export function settle(scan: Scan, seen: Seen | null, keys?: string[]): Seen {
  const now = itemsOf(scan);
  const all = keys === undefined || !seen;
  const items = { ...seen?.items };
  for (const [key, change] of Object.entries(changes(scan, seen))) if (all || keys.includes(key)) change === "gone" ? delete items[key] : (items[key] = now[key]!);
  for (const [key, one] of Object.entries(now)) if (!items[key] && !seen?.roots.includes(one.root)) items[key] = one;
  return { roots: [...new Set([...(seen?.roots ?? []), ...rootsOf(scan)])], items };
}

const RANK: Cell[] = ["own", "on", "shared", "maybe", "unknown", "wrong", "off", "broken", "none"];
const better = (a: Cell, b: Cell) => (RANK.indexOf(a) <= RANK.indexOf(b) ? a : b);
/** Claude 只看技能文件夹的第一层；从 claude.ai 同步来的那里不一样。 */
const reaches = (place: Place, spot: Spot, agent: Agent) => place.readers[agent] !== undefined && !(agent === "claude" && spot.deep && place.scope !== "synced");
export function cellOf(scan: Scan, copy: Copy, spot: Spot, agent: Agent): Cell {
  const place = scan.places[spot.place]!;
  if (!reaches(place, spot, agent)) return "none";
  return copy.broken ? "broken" : spot.off.includes(agent) ? "off" : place.readers[agent]!;
}
export const isShared = (place: Place) => place.readers.codex === "shared";

function skillRow(scan: Scan, name: string, copies: Copy[]): Row {
  const cells: Row["cells"] = { claude: "none", codex: "none", cursor: "none", shared: "none" };
  const marks: ({ id: string } & Partial<Hit>)[] = [];
  for (const copy of copies) {
    if (copy.broken) marks.push({ id: copy.broken });
    if (copy.away) marks.push({ id: "away" });
    const claude = copy.spots.some((spot) => reaches(scan.places[spot.place]!, spot, "claude"));
    marks.push(...copy.marks.filter((mark) => claude || !CLAUDES.includes(mark.id)));
    for (const spot of copy.spots) {
      const place = scan.places[spot.place]!;
      for (const agent of AGENTS) cells[agent] = better(cellOf(scan, copy, spot, agent), cells[agent]);
      if (isShared(place)) cells.shared = better(copy.broken ? "broken" : "own", cells.shared);
      if (spot.deep && place.readers.claude && place.scope !== "synced" && !copy.broken) marks.push({ id: "deep" });
    }
  }
  const whole = copies.filter((copy) => !copy.broken && !copy.away);
  const prints = new Set(whole.map((copy) => copy.print));
  const row: Row = { id: `skill ${name}`, kind: "skill", name, copies, servers: [], cells, marks: gather(marks), same: Math.max(1, ...[...prints].map((print) => whole.filter((copy) => copy.print === print).length)), about: whole.find((copy) => copy.about)?.about ?? "" };
  if (prints.size > 1) row.marks.push({ id: "differ", level: "note", hits: [], count: prints.size });
  return row;
}
function serverRow(name: string, servers: Server[]): Row {
  const cells: Row["cells"] = { claude: "none", codex: "none", cursor: "none", shared: "none" };
  const marks: { id: string }[] = [];
  for (const one of servers) {
    cells[one.agent] = better(one.untyped && one.state !== "off" ? "wrong" : one.state, cells[one.agent]);
    if (one.untyped) marks.push({ id: "untyped" });
    if (one.literal.length) marks.push({ id: "literal" });
  }
  return { id: `server ${name}`, kind: "server", name, copies: [], servers, cells, marks: gather(marks), same: 1, about: [...new Set(servers.map((one) => one.host || one.program || ""))].filter(Boolean).join(say("、", ", ")) };
}
function gather(all: ({ id: string } & Partial<Hit>)[]): Mark[] {
  const out = new Map<string, Mark>();
  for (const { id, file, line, text } of all) {
    const mark = out.get(id) ?? { id, level: LEVELS[id] ?? "note", hits: [] };
    if (file) mark.hits.push({ file, line: line ?? 0, text: text ?? "" });
    out.set(id, mark);
  }
  return [...out.values()];
}

/** 一行里的东西在“上次看到的”里叫什么。 */
export const keysOf = (scan: Scan, row: Row) => (row.kind === "skill" ? row.copies.map((copy) => keyOf(scan, copy)) : row.servers.map(serverKey));
/** 这一行现在的样子，配“知道了”用。 */
const printOf = (row: Row) => [...row.copies.map((copy) => copy.print), ...row.servers.map(serverPrint)].sort().join("|");
const RISK: Record<Level, number> = { bad: 0, care: 1, note: 2 };
export function rowsOf(scan: Scan, seen: Seen | null, quiet: Quiet): Row[] {
  const group = <T extends { name: string }>(all: T[]) => {
    const out = new Map<string, T[]>();
    for (const one of all) out.set(one.name, [...(out.get(one.name) ?? []), one]);
    return [...out];
  };
  // 插件带的用时要加上插件的名字，不会和别的撞
  const skills = scan.copies.map((copy) => {
    const { plugin } = scan.places[copy.spots[0]!.place]!;
    return plugin ? { ...copy, name: `${plugin.split("@")[0]}:${copy.name}` } : copy;
  });
  const rows = [...group(skills).map(([name, copies]) => skillRow(scan, name, copies)), ...group(scan.servers).map(([name, servers]) => serverRow(name, servers))];
  const changed = changes(scan, seen);
  for (const row of rows) {
    const mine = keysOf(scan, row).map((key) => changed[key]);
    for (const id of ["new", "changed"] as const) if (mine.includes(id)) row.marks.push({ id, level: "note", hits: [] });
    const known = quiet[row.id];
    if (known && known.print === printOf(row)) row.marks = row.marks.filter((mark) => !known.ids.includes(mark.id));
    row.marks.sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id));
  }
  for (const [key, change] of Object.entries(changed)) {
    if (change !== "gone") continue;
    const { name, kind, file } = seen!.items[key]!;
    rows.push({ id: `gone ${key}`, kind, name, copies: [], servers: [], cells: { claude: "none", codex: "none", cursor: "none", shared: "none" }, marks: [{ id: "gone", level: "note", hits: [{ file, line: 0, text: "" }] }], same: 1, about: "" });
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }));
}
export const isGone = (row: Row) => row.marks.some((mark) => mark.id === "gone");
/** 要看一眼的，坏了的在前。 */
export const wanting = (rows: Row[]) => rows.filter((row) => row.marks.length).sort((a, b) => RISK[a.marks[0]!.level] - RISK[b.marks[0]!.level]);
/** 用户说知道了：别的提醒记在 `quiet`，新的、改过的、没了的并进 `seen`。 */
export function dismiss(scan: Scan, seen: Seen | null, quiet: Quiet, rows: Row[]): { seen: Seen; quiet: Quiet } {
  const next = { ...quiet };
  const keys: string[] = [];
  for (const row of rows) {
    if (isGone(row)) { keys.push(row.id.slice(5)); continue; }
    keys.push(...keysOf(scan, row));
    const old = quiet[row.id];
    next[row.id] = { print: printOf(row), ids: [...new Set([...(old?.print === printOf(row) ? old.ids : []), ...row.marks.map((mark) => mark.id)])].filter((id) => id !== "new" && id !== "changed") };
  }
  return { seen: settle(scan, seen, keys), quiet: next };
}

/** 同名的几份，Claude 用哪份。`beaten` 是被盖过了；只有一份，或者不归它管，就是空的。 */
export function verdict(scan: Scan, row: Row, copy: Copy): "used" | "beaten" | "" {
  const all = row.copies.flatMap((one) => one.spots.filter((spot) => { const { scope } = scan.places[spot.place]!; return (scope === "user" || scope === "project") && ["own", "shared"].includes(cellOf(scan, one, spot, "claude")); }).map((spot) => ({ one, root: scan.places[spot.place]!.root, rank: (one.command ? 2 : 0) + (scan.places[spot.place]!.scope === "project" ? 1 : 0) })));
  const mine = all.filter((spot) => spot.one === copy);
  if (!mine.length || new Set(all.map((spot) => spot.one)).size < 2) return "";
  return mine.every((spot) => all.some((other) => other.one !== copy && other.rank < spot.rank && (other.root === null || other.root === spot.root))) ? "beaten" : "used";
}
/** Codex 不合并同名的，几份都会列出来。 */
export const codexLists = (scan: Scan, row: Row) => row.copies.filter((copy) => copy.spots.some((spot) => ["own", "shared"].includes(cellOf(scan, copy, spot, "codex")))).length;

export const columnsOf = (scan: Scan, rows: Row[], kind: Row["kind"]): Column[] => {
  const mine = rows.filter((row) => row.kind === kind);
  return [...AGENTS.filter((agent) => scan.agents.includes(agent) || (!scan.agents.length && mine.some((row) => row.cells[agent] !== "none"))), ...(kind === "skill" && mine.some((row) => row.cells.shared !== "none") ? ["shared" as const] : [])];
};
/** `~` 开头的短写法。 */
export const short = (path: string, home: string) => (home && (path === home || path.startsWith(`${home}/`) || path.startsWith(`${home}\\`)) ? `~${path.slice(home.length)}` : path);
/** 停用它要写的那几行，由用户自己贴。 */
export const offLines = (agent: "claude" | "codex", copy: Copy) =>
  agent === "claude" ? JSON.stringify({ skillOverrides: { [copy.name]: "off" } }, null, 2) : `[[skills.config]]\npath = ${JSON.stringify(copy.page)}\nenabled = false\n`;

/** 一条提醒怎么说。只说看到了什么，不下结论。 */
export function told(mark: Mark): { title: string; note?: string } {
  switch (mark.id) {
    case "link": return { title: say("快捷方式已失效", "The link is broken"), note: say("指向的文件夹已不存在", "The folder it points to no longer exists") };
    case "empty": return { title: say("缺少 SKILL.md", "SKILL.md is missing"), note: say("没有这个文件，就不会被识别为技能", "Without this file, it isn’t recognized as a skill") };
    case "away": return { title: say("位于其他位置，尚未允许 Atlas 读取", "It’s in another location Atlas isn’t allowed to read yet"), note: say("这是一个快捷方式。选择指向的文件夹后，即可查看说明和原文。", "This is a link. To see its description and text, choose the folder it points to.") };
    case "header": return { title: say("无法识别文件头", "Couldn’t read the header"), note: say("通常仍可使用，但文件头里的设置都会被忽略，包括“禁止自动使用”", "It’s probably still used, but every setting in the header is ignored, including “don’t use automatically”") };
    case "untyped": return { title: say("有网址，但缺少类型", "It has an address but no type"), note: say("Claude 会跳过这一项。请在这一段中添加 \"type\": \"http\"，也可能是 sse 或 ws。", "Claude skips it. Add \"type\": \"http\" to that section, or sse or ws if that’s what it uses.") };
    case "tools": return { title: say("无需询问即可运行任何命令", "Can run any command without asking"), note: say("使用这个技能的那一轮对话中，Claude 不会事先询问", "While this skill is in use, Claude won’t ask you first") };
    case "runs": return { title: say("使用时会先运行命令", "Runs commands as soon as it’s used"), note: say("Claude 会先运行这些命令，再读取内容", "Claude runs these commands before reading the content") };
    case "hooks": return { title: say("包含钩子", "Includes hooks"), note: say("使用这个技能时，会自动运行钩子里的命令", "The commands in its hooks run automatically while the skill is in use") };
    case "fetch": return { title: say("包含下载后直接运行的命令", "Has a command that downloads something and runs it"), note: say("请确认下载来源", "Check where it downloads from") };
    case "hidden": return { title: say("包含不可见字符", "Contains invisible characters"), note: say("可能是复制时带入的。AI 可以读到，你看不到。", "They may have been copied in by accident. The AI can read them, but you can’t see them.") };
    case "comment": return { title: say("注释中有写给 AI 的内容", "A comment is addressed to the AI"), note: say("注释通常不可见，但 AI 可以读到", "Comments are usually hidden from you, but the AI reads them") };
    case "literal": return { title: say("密钥直接写在文件里", "A key is written in the file"), note: say("密钥会随文件一起备份和同步。可以改为从环境变量读取。", "The key is backed up and synced along with the file. You can read it from an environment variable instead.") };
    case "differ": return { title: say(`${mark.count} 个副本内容不一致`, `${mark.count} copies differ`), note: say("名称相同，各助手使用的可能不是同一个副本", "They share a name, so agents may be using different copies") };
    case "deep": return { title: say("Claude 无法读取", "Claude can’t see it"), note: say("位于分类文件夹中，而 Claude 只读取第一层", "It’s inside a category folder, and Claude only looks at the top level") };
    case "noabout": return { title: say("没有说明", "Has no description"), note: say("AI 根据说明决定何时使用", "The AI uses the description to decide when to use it") };
    case "longabout": return { title: say("说明过长", "The description is too long"), note: say("Claude 只读取前 1,536 个字符", "Claude only reads the first 1,536 characters") };
    case "new": return { title: say("新增", "New"), note: say("上次查看时还没有", "It wasn’t here last time") };
    case "changed": return { title: say("已更改", "Changed"), note: say("内容与上次查看时不同", "It’s different from last time") };
    default: return { title: say("已消失", "Gone"), note: say("上次查看时还在，现在找不到了", "It was here last time") };
  }
}
