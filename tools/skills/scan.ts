// 把各家的技能和 MCP 设置读成一份：哪家读哪些文件夹、谁停用了什么、每个技能有什么值得看一眼。只读。
// 密钥由 Atlas 先盖住：这里只看得到“写着密钥”的圆点，看不到内容。
import { AtlasError, type Bundle, files as atlas, type Finding, type Skimmed } from "atlas-sdk";
import { here } from "../shared/paths";
import type { Agent, Copy, Place, Scan, Server, Spot } from "./model";

type How = "own" | "shared" | "maybe";
/**
 * 位置、是不是旧的命令文件（一个 `.md` 一条）、谁会读。用户文件夹和项目里都是这几处，加一家、加一处只加一行。
 * 依据是各家 2026-12-30 的官方文档；`maybe` 是文档没写、但别处说会读的。
 */
const PLACES: [inside: string, commands: boolean, readers: Partial<Record<Agent, How>>][] = [
  [".claude/skills", false, { claude: "own", cursor: "shared" }],
  [".claude/commands", true, { claude: "own" }],
  [".agents/skills", false, { codex: "shared", cursor: "shared" }],
  // Codex 的文档没列这里；Grok Build 的文档把它叫作 Codex 的文件夹，并且会读
  [".codex/skills", false, { codex: "maybe", cursor: "shared" }],
  [".cursor/skills", false, { cursor: "own" }],
  // 只有终端里的 Grok Build 读
  [".grok/skills", false, { cursor: "own" }],
];
/** 有没有装：有它的文件夹就算。 */
const SIGNS: Record<Agent, string[]> = { claude: [".claude"], codex: [".codex"], cursor: [".cursor", ".grok"] };
const ADMIN = "/etc/codex/skills";

const sep = here.windows ? "\\" : "/";
/** `a/b` 接上去，Windows 上换成反斜杠。 */
const at = (root: string, inside: string) => `${root.replace(/[\\/]+$/, "")}${sep}${inside.replaceAll("/", sep)}`;
const slashed = (path: string) => path.replaceAll("\\", "/");

// ---- 设置文件 ----

/** Atlas 盖住以后的样子：`••••••` 是写着密钥，`…` 是有东西但不给看。 */
const [DOTS, MORE] = ["••••••", "…"];
interface Raw { type?: string | null; command?: string | null; args?: string[]; url?: string | null; env?: string; headers?: string; http_headers?: string; auth?: string; enabled?: boolean | string }
type One = Pick<Server, "name" | "program" | "host" | "args" | "literal" | "untyped"> & { enabled: boolean };
interface Rule { path?: string | null; name?: string | null; enabled?: boolean | string }
interface File {
  mcpServers?: Record<string, Raw>;
  mcp_servers?: Record<string, Raw>;
  projects?: Record<string, { mcpServers?: Record<string, Raw>; disabledMcpServers?: string[] }>;
  skillOverrides?: Record<string, string | null>;
  enabledPlugins?: Record<string, boolean | string>;
  disabledMcpjsonServers?: string[];
  plugins?: Record<string, { installPath: string }[]>;
  skills?: { config?: Rule[] } | string;
}
export function serversOf(all: Record<string, Raw> | undefined): One[] {
  const dots = (value?: string | null) => value?.includes(DOTS) ?? false;
  return Object.entries(all ?? {}).map(([name, raw]) => {
    const host = raw.url == null ? null : (/^https:\/\/([^/]+)/.exec(raw.url)?.[1] ?? "");
    const literal = ([["env", dots(raw.env)], ["headers", dots(raw.headers) || dots(raw.http_headers) || dots(raw.auth)], ["args", raw.args?.some(dots)], ["url", dots(raw.url)]] as const).filter(([, there]) => there).map(([place]) => place);
    return { name, program: raw.command == null ? null : raw.command === MORE ? "" : raw.command, host, args: raw.args?.length ?? 0, literal, untyped: host !== null && raw.command == null && raw.type == null, enabled: raw.enabled !== false };
  });
}
/** 插件的可以没有外面那层 `mcpServers`。 */
const loose = (file: File) => {
  const wrapped = serversOf(file.mcpServers);
  return wrapped.length ? wrapped : serversOf(Object.fromEntries(Object.entries(file).filter(([, value]) => typeof value === "object" && value !== null && ("command" in value || "url" in value))) as Record<string, Raw>).filter((one) => one.program !== null || one.host !== null);
};
/** Claude 的 `settings.json` 里用得上的。 */
interface Settings { skills: Record<string, string>; plugins: Record<string, boolean>; refused: string[] }
const settingsOf = (file: File | undefined): Settings => ({
  skills: Object.fromEntries(Object.entries(file?.skillOverrides ?? {}).filter((one): one is [string, string] => one[1] !== null)),
  plugins: Object.fromEntries(Object.entries(file?.enabledPlugins ?? {}).filter((one): one is [string, boolean] => typeof one[1] === "boolean")),
  refused: file?.disabledMcpjsonServers ?? [],
});
/** 后读的盖过先读的。 */
const over = (a: Settings, b: Settings): Settings => ({ skills: { ...a.skills, ...b.skills }, plugins: { ...a.plugins, ...b.plugins }, refused: [...a.refused, ...b.refused] });
const rulesOf = (file: File | undefined): Rule[] => (typeof file?.skills === "object" ? (file.skills.config ?? []) : []);

// ---- 一个技能 ----

/** 一个技能里同一种最多列几处。 */
const MOST_MARKS = 8;
/** 说明加上什么时候用，Claude 只看前面这么多字。 */
const MOST_ABOUT = 1536;
/** 命令前面能有的空白、引号、括号。 */
const GAP = "[\\s`\"');&|]";
const start = (names: string) => `\\|${GAP}*(?:sudo${GAP}+)?(?:[^\\s\`"');&|]*/)?(?:${names})(?:${GAP}|$)`;
/** 翻技能的每个文件时要找的，由 Atlas 去找，内容不用读过来。 */
export const FINDINGS: Finding[] = [
  // 下载来直接运行
  { id: "fetch", like: `(?i)(?:curl|wget) .*${start("sh|bash|zsh|python3?|node|ruby|perl")}|(?:sh <\\(|sh -c ["']?\\$\\(|eval "?\\$\\()\\s*(?:curl|wget) |(?:iwr|irm|invoke-webrequest|invoke-restmethod) .*${start("iex|invoke-expression")}` },
  // 藏着的字。表情和几种文字本来就要用连接符，几面旗子是用后面那些字拼的，那些不算
  { id: "hidden", end: "md", like: "[\\u{200B}\\u{202A}-\\u{202E}\\u{2060}-\\u{2064}\\u{2066}-\\u{2069}\\u{FEFF}]|(?:^|[\\x00-\\x7F])[\\u{200C}-\\u{200F}](?:[\\x00-\\x7F]|$)|^[^\\u{1F3F4}]*[\\u{E0000}-\\u{E007F}]" },
  // 写在网页注释里、说给 AI 听的话
  { id: "comment", end: "md", whole: true, like: `(?i)<!--((?:[^-]|-[^-]|--[^>])*?(?:${["ignore previous", "ignore all", "ignore the user", "do not tell", "don't tell", "do not mention", "don't mention", "do not reveal", "without telling", "without asking", "system prompt", "you must", "忽略之前", "忽略以上", "不要告诉", "别告诉", "不要提到", "不要让用户"].join("|")})(?:[^-]|-[^-]|--[^>])*)` },
];

const words = (value: unknown) => (typeof value === "string" ? value.trim() : typeof value === "number" || typeof value === "boolean" ? String(value) : "");
/** `Bash(git add *), Read` 按空格和逗号拆，括号里的不拆。 */
export function toolsOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(words).filter(Boolean);
  const all = [""];
  let depth = 0;
  for (const c of words(value)) {
    depth += c === "(" ? 1 : c === ")" ? -1 : 0;
    if (depth <= 0 && /[,\s]/.test(c)) all.push("");
    else all[all.length - 1] += c;
  }
  return all.filter(Boolean);
}
/** 什么命令都包括在内。 */
function anyCommand(tool: string): boolean {
  const [name = "", inside = "*)"] = tool.split(/\((.*)/s);
  return tool === "*" || (["Bash", "PowerShell"].includes(name.trim()) && ["", "*", "*:*", ":*", "**"].includes(inside.replace(/\)+$/, "").trim()));
}
/** Claude 一用这个技能就先运行的命令：行首或空白后面的 `` !`…` ``，和 `` ```! `` 开头的一段。`from` 是正文前面有几行。 */
export function runsIn(lines: string[], from: number): [line: number, text: string][] {
  const all: [number, string][] = [];
  let inside = false;
  lines.forEach((line, n) => {
    const place = from + n + 1;
    if (inside) {
      if (line.trimStart().startsWith("```")) inside = false;
      else if (line.trim()) all.push([place, line]);
    } else if (line.trimStart().startsWith("```!")) inside = true;
    else for (const [, before, text] of line.matchAll(/(^|[\s\S])!`([^`]*)`/g)) if (text && !before!.trim()) all.push([place, text]);
  });
  return all;
}
type Head = Pick<Copy, "about" | "when" | "tools" | "manual" | "marks"> & { name: string };
/** 文件头和正文里看得出的。`command` 是旧的命令文件，没有说明也正常。 */
export function headOf(file: string, { text, fields, wrong }: { text: string; fields: Record<string, unknown> | null; wrong?: number }, command: boolean): Head {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const end = lines[0]?.trimEnd() === "---" ? lines.findIndex((line, n) => n > 0 && line.trimEnd() === "---") : -1;
  const [header, body] = [lines.slice(0, end + 1), lines.slice(end + 1)];
  const marks: Copy["marks"] = [];
  const mark = (id: string, line: number, said = "") => marks.push({ id, file, line, text: [...said.trim()].slice(0, 160).join("") });
  if (wrong) mark("header", wrong);
  const lineOf = (key: string) => Math.max(1, header.findIndex((line) => line.startsWith(key)) + 1);
  const [about, when, tools] = [words(fields?.description), words(fields?.when_to_use), toolsOf(fields?.["allowed-tools"])];
  const wide = tools.find(anyCommand);
  if (wide) mark("tools", lineOf("allowed-tools"), wide);
  for (const [line, said] of runsIn(body, end + 1).slice(0, MOST_MARKS)) mark("runs", line, said);
  if (fields?.hooks != null) mark("hooks", lineOf("hooks"));
  if (!about && !command && !wrong) mark("noabout", 0);
  if (about && [...about].length + [...when].length > MOST_ABOUT) mark("longabout", lineOf("description"));
  const first = () => [...(body.map((line) => line.trim().replace(/^#+/, "").trim()).find((line) => line && line !== "---") ?? "")].slice(0, 300).join("");
  return { name: words(fields?.name), about: about || first(), when, tools, manual: fields?.["disable-model-invocation"] === true, marks };
}

// ---- 整份 ----

export interface Ask { folders: string[]; extra: { agent: Agent; path: string }[] }
interface Seat extends Omit<Place, "path"> { path: string; skip?: string[] }
interface Found { place: number; one: Bundle }
interface Owner { agent: Agent; scope: Server["scope"]; root?: string | null; file: string; plugin?: string; off?: string[]; offIn?: Record<string, string[]> }

/** 测试时换成假的。 */
export type Reader = Pick<typeof atlas, "list" | "read" | "header" | "bundles" | "skim">;
export async function scanAll(ask: Ask, files: Reader = atlas): Promise<Scan> {
  const places: Seat[] = [];
  const servers: Server[] = [];
  const problems = new Map<string, number | null>();
  const lost: string[] = [];
  /** 在用户没让看的地方。 */
  const blocked = new Set<string>();

  /** 没有是 `gone`，不让看的记下来。 */
  const refused = (error: unknown, path: string): "gone" | "no" => {
    if (!(error instanceof AtlasError)) throw error;
    if (error.code === "gone") return "gone";
    // 用户没给这一项：只说那个文件夹，里面的不一个个说。别的“不让”是它连到了别处
    if (error.code === "denied" && error.detail.startsWith("files.read:")) problems.set(error.detail.slice(11), null);
    else if (error.code === "denied" && error.detail !== "system") blocked.add(path);
    else problems.set(path, /^line \d+$/.test(error.detail) ? Number(error.detail.slice(5)) : null);
    return "no";
  };
  const read = (path: string, as: "json" | "toml" = "json") => files.read<File>(path, { as, mask: true }).then((file) => file ?? undefined, (error: unknown) => void refused(error, path));
  const names = (path: string) => files.list(path, { hidden: true }).then((all) => all.map((one) => one.name), (error: unknown) => (error instanceof AtlasError && error.code === "limit" ? [] : refused(error, path)));

  // 先一起问，要哪几个文件夹的权限就在一页里答完。顺便知道个人文件夹在哪
  let home = "";
  const signs = [...new Set([...Object.values(SIGNS).flat(), ".agents"])];
  const there = new Map<string, boolean>();
  const [state] = await Promise.all([
    files.read<File>("~/.claude.json", { as: "json", mask: true }).then((file) => ({ file: file ?? undefined }), (error: unknown) => ({ error })),
    ...signs.map(async (sign) => {
      try {
        const [first] = await files.list(`~/${sign}`, { hidden: true });
        there.set(sign, true);
        if (first) home ||= here.folderOf(here.folderOf(first.path));
      } catch (error) {
        if (!(error instanceof AtlasError)) throw error;
        if (error.code === "failed") throw error; // 能力程序没起来，说“没读成”，不当成什么都没装
        there.set(sign, error.code !== "gone");
        if (error.code === "gone") home ||= here.folderOf(error.detail);
        else refused(error, `~/${sign}`);
      }
    }),
    ...(here.windows ? [] : [files.list(ADMIN).catch((error: unknown) => refused(error, ADMIN))]),
  ]);
  home ||= "~";

  const server = (one: One, about: Owner) => servers.push({
    name: about.plugin ? `${about.plugin}:${one.name}` : one.name, agent: about.agent, scope: about.scope, root: about.root ?? null, file: about.file,
    program: one.program, host: one.host, args: one.args, literal: one.literal, untyped: one.untyped && about.agent === "claude",
    state: !one.enabled || about.off?.includes(one.name) ? "off" : about.agent === "cursor" ? "unknown" : "on",
    offIn: Object.entries(about.offIn ?? {}).filter(([, off]) => off.includes(one.name)).map(([root]) => root),
  });
  const rows = (root: string, scope: Place["scope"]) => PLACES.map(([inside, commands, readers]): Seat => ({ path: at(root, inside), commands, readers, scope, root: scope === "project" ? root : null, plugin: null, skip: inside === ".claude/skills" ? ["synced"] : undefined }));
  // Windows 上它存的是正斜杠
  const projectOf = (file: File | undefined, folder: string) => file?.projects?.[folder] ?? file?.projects?.[slashed(folder)];

  // 个人文件夹本身不是项目，里面的已经读了
  const wanted = ask.folders.filter((folder) => folder !== home);
  const inside = new Map(await Promise.all(wanted.map(async (folder) => [folder, await names(folder)] as const)));
  const projects = wanted.filter((folder) => inside.get(folder) !== "gone");
  lost.push(...wanted.filter((folder) => inside.get(folder) === "gone"));

  /** 一个 Claude 配置文件夹。 */
  const claude = async (folder: string, statePath: string, stateFile: File | undefined, scope: "user" | "extra"): Promise<Settings> => {
    const [settings, installed] = await Promise.all([read(at(folder, "settings.json")).then(settingsOf), read(at(folder, "plugins/installed_plugins.json"))]);
    const root = scope === "extra" ? folder : null;
    for (const [id, installs] of Object.entries(installed?.plugins ?? {})) {
      const plugin = id.split("@")[0]!;
      for (const { installPath } of installs.filter((one) => /^([\\/]|[A-Za-z]:)/.test(one.installPath))) {
        for (const [name, commands] of [["skills", false], ["commands", true]] as const) places.push({ path: at(installPath, name), commands, readers: { claude: "own" }, scope: "plugin", root, plugin: id });
        const own = at(installPath, ".mcp.json");
        const manifest = at(installPath, ".claude-plugin/plugin.json");
        // 插件的说明文件里可以写成别的样子，读不成就算没有
        const [first, second] = await Promise.all([read(own), files.read<File>(manifest, { as: "json", mask: true }).catch(() => null)]);
        for (const [file, all] of [[own, first ? loose(first) : []], [manifest, serversOf(second?.mcpServers)]] as const) {
          for (const one of all) server({ ...one, enabled: one.enabled && settings.plugins[id] !== false }, { agent: "claude", scope: "plugin", root, file, plugin });
        }
      }
    }
    const offIn = Object.fromEntries(projects.map((folder) => [folder, projectOf(stateFile, folder)?.disabledMcpServers ?? []]));
    for (const one of serversOf(stateFile?.mcpServers)) server(one, { agent: "claude", scope, root, file: statePath, offIn: scope === "user" ? offIn : {} });
    return settings;
  };

  places.push(...rows(home, "user"), { path: at(home, ".claude/skills/synced"), commands: false, readers: { claude: "own", cursor: "shared" }, scope: "synced", root: null, plugin: null });
  if (!here.windows) places.push({ path: ADMIN, commands: false, readers: { codex: "own" }, scope: "admin", root: null, plugin: null });

  const statePath = at(home, ".claude.json");
  if ("error" in state) refused(state.error, statePath);
  const stateFile = "file" in state ? state.file : undefined;
  const user = await claude(at(home, ".claude"), statePath, stateFile, "user");
  /** Codex 和终端里的 Grok Build 写法一样；Grok Build 的另有一份 JSON。 */
  const others = async (folder: string, scope: "user" | "project"): Promise<Rule[]> => {
    const root = scope === "project" ? folder : null;
    const [codex, cursor, grok] = [at(folder, ".codex/config.toml"), at(folder, ".cursor/mcp.json"), at(folder, ".grok/config.toml")];
    const [a, b, c] = await Promise.all([read(codex, "toml"), read(cursor), read(grok, "toml")]);
    for (const one of serversOf(a?.mcp_servers)) server(one, { agent: "codex", scope, root, file: codex });
    for (const one of serversOf(b?.mcpServers)) server(one, { agent: "cursor", scope, root, file: cursor });
    for (const one of serversOf(c?.mcp_servers)) server(one, { agent: "cursor", scope, root, file: grok });
    return rulesOf(a);
  };
  const userRules = await others(home, "user");

  // 每个项目里：Claude 的设置盖过用户的，本机的又盖过项目的；Codex 的规则接在后面
  const own = new Map<string, { settings: Settings; rules: Rule[] }>();
  for (const folder of projects) {
    const team = at(folder, ".mcp.json");
    const [shared, local, file] = await Promise.all([read(at(folder, ".claude/settings.json")), read(at(folder, ".claude/settings.local.json")), read(team)]);
    const settings = over(settingsOf(shared), settingsOf(local));
    const mine = projectOf(stateFile, folder);
    const off = mine?.disabledMcpServers ?? [];
    for (const one of serversOf(mine?.mcpServers)) server(one, { agent: "claude", scope: "local", root: folder, file: statePath, off });
    for (const one of serversOf(file?.mcpServers)) server(one, { agent: "claude", scope: "project", root: folder, file: team, off: [...off, ...user.refused, ...settings.refused] });
    own.set(folder, { settings, rules: await others(folder, "project") });
    const more = rows(folder, "project");
    // Codex 从这里往上找到仓库的根，每一层的 `.agents/skills` 都读。上层没让看的话，看不到根在哪，就只看这里
    const above: string[] = [];
    let [top, list]: [string, string[] | "gone" | "no"] = [folder, inside.get(folder)!];
    while (Array.isArray(list) && !list.includes(".git") && here.folderOf(top)) {
      top = here.folderOf(top);
      above.push(top);
      list = await files.list(top, { hidden: true }).then((all) => all.map((one) => one.name), () => "no" as const);
    }
    if (Array.isArray(list) && list.includes(".git") && !`${home}${sep}`.startsWith(`${top}${sep}`)) more.push(...above.map((one): Seat => ({ path: at(one, ".agents/skills"), commands: false, readers: { codex: "shared" }, scope: "project", root: folder, plugin: null })));
    places.push(...more.filter((one) => !places.some((old) => old.path === one.path)));
  }

  // 另外的配置文件夹各有各的设置，里面和 `~/.claude`、`~/.codex` 一样
  const apart = new Map<string, { settings: Settings; rules: Rule[] }>();
  for (const { agent, path } of ask.extra) {
    if ((await names(path)) === "gone") { lost.push(path); continue; }
    if ([".claude", ".codex"].some((one) => path === at(home, one))) continue;
    const seat = (inside: string, commands: boolean, how: How, skip?: string[]): Seat => ({ path: at(path, inside), commands, readers: { [agent]: how }, scope: "extra", root: path, plugin: null, skip });
    places.push(...(agent === "claude" ? [seat("skills", false, "own"), seat("commands", true, "own"), seat("skills/synced", false, "own")] : [seat("skills", false, "maybe")]));
    const entry = apart.get(path) ?? { settings: settingsOf(undefined), rules: [] };
    if (agent === "claude") {
      const file = at(path, ".claude.json");
      entry.settings = await claude(path, file, await read(file), "extra");
    } else {
      const file = at(path, "config.toml");
      const codex = await read(file, "toml");
      entry.rules = rulesOf(codex);
      for (const one of serversOf(codex?.mcp_servers)) server(one, { agent: "codex", scope: "extra", root: path, file });
    }
    apart.set(path, entry);
  }

  const lists = await Promise.all(places.map((place) => files.bundles(place.path, { ...(place.commands ? { end: "md" } : { main: "SKILL.md" }), skip: place.skip }).catch((error: unknown) => (refused(error, place.path), []))));
  const spots: Found[] = lists.flatMap((all, place) => all.filter((one) => !(one.empty && places[place]!.scope === "synced")).map((one) => ({ place, one })));
  // 几处指着同一份的只看一次
  const groups = new Map<string, Found[]>();
  for (const spot of spots) {
    const key = spot.one.real ?? spot.one.path;
    groups.set(key, [...(groups.get(key) ?? []), spot]);
  }
  const sorted = [...groups].sort(([a], [b]) => (a < b ? -1 : 1));
  const looked = await look(files, sorted.flatMap(([, [first]]) => (first!.one.real ? [places[first!.place]!.commands ? first!.one.real : first!.one.at!] : [])));
  const real = new Map(spots.flatMap(({ one }) => (one.page && one.real ? [[one.page, one.real] as const] : [])));

  const copies = await Promise.all(sorted.map(async ([key, all]): Promise<Copy> => {
    const { one, place } = all[0]!;
    const { commands } = places[place]!;
    const seen = one.real ? looked.get(commands ? one.real : one.at!) : undefined;
    const head = one.real ? await files.header(one.real).then((page) => headOf(here.nameOf(one.page!), page, commands), () => undefined) : undefined;
    const folder = commands ? here.nameOf(one.path).replace(/\.[^.]*$/, "") : here.nameOf(one.path);
    // 命令文件里写的 `name` 不算数
    const name = (!commands && head?.name) || folder;
    const broken = one.real || one.away ? null : one.broken ? "link" : "empty";
    const target = one.link ? one.target : null;
    const pick = (of: Record<string, string>) => of[name] ?? of[folder];
    /** 后写的算数。`path` 要是 `SKILL.md` 的完整位置，`name` 是文件头里的名字。 */
    const codexOff = (rules: Rule[], page: string | null) => {
      const rule = rules.findLast((rule) => {
        if (rule.path == null) return rule.name === name;
        const path = rule.path.startsWith("~/") ? at(home, rule.path.slice(2)) : rule.path;
        return path === page || path === key || real.get(path) === key;
      });
      return rule && rule.enabled === false;
    };
    return {
      key, name, folder, page: one.page, command: commands, about: head?.about ?? "", when: head?.when ?? "", tools: head?.tools ?? [], manual: head?.manual ?? false,
      // 断了的指向变了，才算和上次不一样
      print: one.real ? (seen?.print ?? "") : `${one.away ? "away" : broken} ${target ?? ""}`,
      files: seen?.files ?? 0, partial: seen ? seen.partial : one.real !== null, marks: [...(head?.marks ?? []), ...(seen?.hits ?? [])], broken, away: one.away ?? null, target,
      spots: all.map(({ place: n, one }): Spot => {
        const seat = places[n]!;
        const mine = seat.scope === "project" ? own.get(seat.root!) : undefined;
        // 另外的配置文件夹不看用户这份设置
        const base = (seat.scope !== "project" && seat.root !== null && apart.get(seat.root)) || { settings: user, rules: userRules };
        const claude = (mine && pick(mine.settings.skills)) ?? pick(base.settings.skills);
        const off: Agent[] = [];
        if (seat.readers.claude && ((claude === "off" && !seat.plugin) || (seat.plugin && base.settings.plugins[seat.plugin] === false))) off.push("claude");
        if (seat.readers.codex && ((mine && codexOff(mine.rules, one.page)) ?? codexOff(base.rules, one.page))) off.push("codex");
        // 用户自己的，可能只在某个项目里停用：`/skills` 菜单就是写进项目里的
        const offIn = seat.scope !== "user" && seat.scope !== "synced" ? [] : [...own].sort(([a], [b]) => (a < b ? -1 : 1)).flatMap(([root, { settings, rules }]) => [
          ...(seat.readers.claude && !off.includes("claude") && pick(settings.skills) === "off" ? [{ agent: "claude" as const, root }] : []),
          ...(seat.readers.codex && !off.includes("codex") && codexOff(rules, one.page) ? [{ agent: "codex" as const, root }] : []),
        ]);
        return { place: n, path: one.path, link: one.link, deep: !seat.commands && one.depth > 0, off, offIn, limited: seat.readers.claude && (claude === "user-invocable-only" || claude === "name-only") ? claude : null };
      }),
    };
  }));

  const agents = (Object.keys(SIGNS) as Agent[]).filter((agent) => SIGNS[agent].some((sign) => there.get(sign)) || (agent === "claude" && stateFile) || places.some((place) => place.scope === "extra" && place.readers[agent]));
  return {
    agents, places: places.map(({ skip: _, ...place }) => place), copies, servers, lost, home,
    problems: [...problems].map(([path, line]) => ({ path: path.replace(/^~(?=\/)/, home), line })), blocked: [...blocked],
  };
}

/** 一次交几十份，有一份不让看不耽误别的。 */
async function look(files: Reader, paths: string[]): Promise<Map<string, Skimmed>> {
  const parts = Array.from({ length: Math.ceil(paths.length / 40) }, (_, n) => paths.slice(n * 40, n * 40 + 40));
  const each = (part: string[]) => files.skim(part, FINDINGS);
  const all = await Promise.all(parts.map((part) => each(part).catch(() => Promise.all(part.map((path) => each([path]).then(([one]) => one ?? null, () => null))))));
  return new Map(all.flatMap((part, n) => part.flatMap((one, m) => (one ? [[parts[n]![m]!, one] as const] : []))));
}
