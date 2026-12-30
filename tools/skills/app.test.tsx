import { expect, open, test } from "nsh/test";

const place = (path: string, readers: object, more: object = {}) => ({ path, scope: "user", root: null, plugin: null, commands: false, readers, ...more });
const copy = (name: string, at: number, more: object = {}) => ({ key: `/u/${at}/${name}/SKILL.md`, name, folder: name, page: `/u/${at}/${name}/SKILL.md`, command: false, about: `${name} 的说明`, when: "", tools: [], manual: false, print: "1", files: 1, partial: false, marks: [], broken: null, target: null, spots: [{ place: at, path: `/u/${at}/${name}`, link: false, deep: false, off: [], offIn: [], limited: null }], ...more });
const FULL = {
  agents: ["claude", "codex"], home: "/u", problems: [], lost: [],
  places: [place("/u/.claude/skills", { claude: "own", cursor: "shared" }), place("/u/.codex/skills", { codex: "maybe", cursor: "shared" })],
  copies: [copy("deploy", 0, { tools: ["Bash"], marks: [{ id: "tools", file: "SKILL.md", line: 4, text: "Bash" }] }), copy("notes", 1)],
  servers: [{ name: "github", agent: "claude", scope: "user", root: null, file: "/u/.claude.json", program: null, host: "api.example.com", args: 0, literal: ["headers"], state: "on", offIn: [], untyped: false }],
};
async function start(command: string, found: object | null, input: object | null = null) {
  const ran: { args: string[]; input?: string }[] = [];
  const [opened, copied, revealed]: [any[], string[], string[]] = [[], [], []];
  const saved = new Map<string, string>();
  const handlers = {
    "tool.ready": null, "ui.set": null, "ui.window": null, "ui.key": null, "ui.toast": null, "settings.all": {}, "settings.list": [], "commands.hotkeyList": [],
    "ui.open": async (data: any) => void opened.push(data), "clipboard.write": async ({ text }: any) => void copied.push(text), "files.reveal": async ({ path }: any) => (revealed.push(path), true), "files.pick": ["/w/shop"],
    "db.run": async (steps: any) => steps.map(({ sql, params }: any) => { if (sql.startsWith("INSERT")) saved.set(params[0], params[1]); return sql.startsWith("SELECT") && saved.has(params[0]) ? [{ value: saved.get(params[0]) }] : []; }),
    "program.run": async ({ args, input }: any) => (ran.push({ args, input }), found ? { code: 0, err: "", out: JSON.stringify(args[0] === "scan" ? found : { text: "原文在这里", more: false }) } : { code: 1, out: "", err: "程序没有启动" }),
  };
  const it = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 1060, height: 700, host: { handlers } } as never);
  await it.wait(50);
  await it.host.send("run", { command, input } as never);
  await it.wait(300);
  return { it, ran, opened, copied, revealed, saved };
}
const row = (name: string) => `role:button[/^${name}，/]`;

test("先给要看一眼的；点开看原因和原文；知道了就不再列", async () => {
  const { it, ran, saved } = await start("desk", FULL);
  expect(it.count(row("deploy"))).toBe(1);
  expect(it.count(row("notes"))).toBe(0);
  await it.press(row("deploy"));
  await it.wait(100);
  await it.waitFor("SKILL.md 第 4 行");
  await it.waitFor("原文在这里");
  expect(ran.at(-1)!.args).toEqual(["read", "/u/0/deploy/SKILL.md"]);
  await it.press("label:知道了");
  await it.wait(100);
  expect(it.count("role:radio[看一眼 1]")).toBe(1);
  expect(saved.get("quiet")).toContain("tools");
});
test("Codex 那处照实说文档没写；MCP 只说密钥写在哪", async () => {
  const { it } = await start("desk", FULL);
  await it.press("role:radio[技能 2]");
  expect(it.count("role:button[notes，notes 的说明，Codex：可能会读，官方文档没写]")).toBe(1);
  await it.press("role:radio[MCP 1]");
  await it.press(row("github"));
  await it.wait(50);
  await it.waitFor("密钥直接写在请求头里，内容不显示");
});
test("一家都没装、没读成，都有话说", async () => {
  const none = await start("desk", { ...FULL, agents: [], copies: [], servers: [] });
  await none.it.waitFor("没找到编程助手");
  const failed = await start("desk", null);
  await failed.it.waitFor("程序没有启动");
  expect(failed.it.count("label:再试一次")).toBe(1);
});
test("设置里加了项目，就带着它再读一次", async () => {
  const { it, ran } = await start("settings", FULL);
  await it.press("label:加一个项目");
  await it.wait(200);
  expect(JSON.parse(ran.at(-1)!.input!)).toEqual({ folders: ["/w/shop"], extra: [] });
});
