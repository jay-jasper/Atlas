import { expect, test } from "nsh/test";
import { type Agent, changes, columnsOf, type Copy, dismiss, isGone, offLines, type Place, type Row, rowsOf, type Scan, type Server, settle, short, verdict, wanting } from "./model";

const PLACES: Place[] = [
  { path: "/u/.claude/skills", scope: "user", root: null, plugin: null, commands: false, readers: { claude: "own", cursor: "shared" } },
  { path: "/u/.agents/skills", scope: "user", root: null, plugin: null, commands: false, readers: { codex: "shared", cursor: "shared" } },
  { path: "/u/.codex/skills", scope: "user", root: null, plugin: null, commands: false, readers: { codex: "maybe", cursor: "shared" } },
  { path: "/w/.claude/skills", scope: "project", root: "/w", plugin: null, commands: false, readers: { claude: "own", cursor: "shared" } },
  { path: "/u/.claude/commands", scope: "user", root: null, plugin: null, commands: true, readers: { claude: "own" } },
];
const copy = (name: string, places: number[], more: Partial<Copy> & { off?: Agent[]; deep?: boolean } = {}): Copy => {
  const { off = [], deep = false, ...rest } = more;
  const path = (n: number) => `${PLACES[n]!.path}/${name}`;
  return { key: `${path(places[0]!)}/SKILL.md`, name, folder: name, page: `${path(places[0]!)}/SKILL.md`, command: false, about: "说明", when: "", tools: [], manual: false, print: "1", files: 1, partial: false, marks: [], broken: null, away: null, target: null, spots: places.map((place) => ({ place, path: path(place), link: false, deep, off, offIn: [], limited: null })), ...rest };
};
const server = (name: string, agent: Agent, more: Partial<Server> = {}): Server => ({ name, agent, scope: "user", root: null, file: `/u/.${agent}`, program: "npx", host: null, args: 0, literal: [], state: "on", offIn: [], untyped: false, ...more });
const scan = (copies: Copy[], servers: Server[] = [], places = PLACES): Scan => ({ agents: ["claude", "codex", "cursor"], places, copies, servers, problems: [], lost: [], blocked: [], home: "/u" });
const one = (all: Row[], name: string) => all.find((row) => row.name === name)!;
const ids = (row: Row) => row.marks.map((mark) => mark.id);

test("每一格：自己的、共用的、文档没写的、停用的、断了的", () => {
  const all = scan([copy("a", [0]), copy("b", [1]), copy("c", [2]), copy("d", [1], { off: ["codex"] }), copy("e", [0], { broken: "link" }), copy("f", [0], { deep: true })]);
  const cells = (name: string) => { const { claude, codex, cursor, shared } = one(rowsOf(all, null, {}), name).cells; return [claude, codex, cursor, shared].join(" "); };
  expect(["a", "b", "c", "d", "e", "f"].map(cells)).toEqual(["own none shared none", "none shared shared own", "none maybe shared none", "none off shared own", "broken none broken none", "none none shared none"]);
  expect(columnsOf(all, rowsOf(all, null, {}), "skill")).toEqual(["claude", "codex", "cursor", "shared"]);
  expect(columnsOf({ ...all, agents: ["claude"] }, rowsOf(scan([copy("a", [0])]), null, {}), "skill")).toEqual(["claude"]);
});
test("同名：内容一样只说几份，不一样才要看；个人的盖过项目的，技能盖过命令文件", () => {
  const mine = copy("a", [0]);
  const theirs = copy("a", [3], { print: "2" });
  const old = copy("a", [4], { print: "3", command: true });
  const all = scan([mine, theirs, old, copy("b", [0]), copy("b", [1])]);
  const rows = rowsOf(all, null, {});
  expect([ids(one(rows, "a")), one(rows, "a").marks[0]!.count, ids(one(rows, "b")), one(rows, "b").same]).toEqual([["differ"], 3, [], 2]);
  expect([mine, theirs, old].map((each) => verdict(all, one(rows, "a"), each))).toEqual(["used", "beaten", "beaten"]);
  expect(verdict(all, one(rows, "b"), all.copies[3]!)).toBe("");
});
test("和上次比：第一次不标；新的、改过的、没了的；刚加的项目和读不懂的文件不算", () => {
  const first = scan([copy("a", [0]), copy("b", [0])], [server("m", "claude")], PLACES.filter((place) => !place.root));
  const seen = settle(first, null);
  expect(changes(first, null)).toEqual({});
  const now = scan([copy("a", [0], { print: "2" }), copy("c", [0]), copy("p", [3])]);
  expect(Object.values(changes(now, seen)).sort()).toEqual(["changed", "gone", "gone", "new"]);
  expect(Object.values(changes({ ...now, problems: [{ path: "/u/.claude", line: 3 }] }, seen)).sort()).toEqual(["changed", "gone", "new"]);
  // 刚加进来的先记下，下次再有才算新的
  const joined = settle(now, seen, []);
  expect(Object.values(changes(now, joined)).sort()).toEqual(["changed", "gone", "gone", "new"]);
  expect(Object.values(changes({ ...now, copies: [...now.copies, copy("q", [3])] }, joined)).filter((change) => change === "new").length).toBe(2);
});
test("知道了以后不再出现，内容变了再出现", () => {
  const risky = copy("a", [0], { marks: [{ id: "tools", file: "SKILL.md", line: 3, text: "Bash" }] });
  const all = scan([risky, copy("n", [0])], [server("k", "codex", { literal: ["env"] })]);
  const old = settle(scan([risky, copy("x", [0])], all.servers), null);
  const rows = wanting(rowsOf(all, old, {}));
  expect(rows.map((row) => `${row.name} ${ids(row).join()}`)).toEqual(["a tools", "k literal", "n new", "x gone"]);
  const { seen, quiet } = dismiss(all, old, {}, rows);
  expect(wanting(rowsOf(all, seen, quiet))).toEqual([]);
  const later = wanting(rowsOf({ ...all, copies: [{ ...risky, print: "9" }] }, seen, quiet));
  expect(later.map((row) => `${row.name} ${ids(row).join()}`)).toEqual(["a tools,changed", "n gone"]);
  expect(later.filter(isGone).length).toBe(1);
});
test("只有 Claude 认的写法，它读不到就不提", () => {
  const marks = [{ id: "tools", file: "SKILL.md", line: 3, text: "Bash" }, { id: "fetch", file: "SKILL.md", line: 9, text: "curl" }];
  const rows = rowsOf(scan([copy("a", [0], { marks }), copy("b", [1], { marks })]), null, {});
  expect([ids(one(rows, "a")), ids(one(rows, "b"))]).toEqual([["tools", "fetch"], ["fetch"]]);
});
test("短写法和停用的写法", () => {
  expect([short("/u/.claude", "/u"), short("/user/x", "/u")]).toEqual(["~/.claude", "/user/x"]);
  expect(JSON.parse(offLines("claude", copy("a", [0])))).toEqual({ skillOverrides: { a: "off" } });
  expect(offLines("codex", copy("a", [1]))).toContain('path = "/u/.agents/skills/a/SKILL.md"');
});
