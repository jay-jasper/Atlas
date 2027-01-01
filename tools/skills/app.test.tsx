import { expect, open, test } from "nsh/test";

/** 假的个人文件夹 `/u`。`skills` 是放在哪、说明里还写了什么；设置是 Atlas 盖过密钥以后的样子。 */
interface Fake { skills: Record<string, string>; files: Record<string, object>; away?: Record<string, string> }
const FULL: Fake = {
  skills: { "/u/.claude/skills/deploy": "allowed-tools: Bash", "/u/.codex/skills/notes": "" },
  files: { "/u/.claude.json": { mcpServers: { github: { type: "http", url: "https://api.example.com", headers: "••••••" } } } },
};
const gone = (path: string) => { throw new Error(`gone:${path}`); };
function atlasOf(fake: Fake, asked: string[]) {
  const full = (path: string) => path.replace(/^~/, "/u");
  const under = (path: string) => [...Object.keys(fake.skills), ...Object.keys(fake.files), ...Object.keys(fake.away ?? {})].filter((one) => one.startsWith(`${path}/`));
  const bundle = (path: string, more: object) => ({ path, page: null, real: null, at: path, link: false, target: null, depth: 0, ...more });
  return {
    "files.list": async ({ path }: any) => (under(full(path)).length || path === "/w/shop" ? [{ name: "x", path: `${full(path)}/x` }] : gone(full(path))),
    "files.bundles": async ({ path }: any) => under(path).filter((one) => one in fake.skills || one in (fake.away ?? {})).map((one) => (one in fake.skills ? bundle(one, { page: `${one}/SKILL.md`, real: `${one}/SKILL.md` }) : bundle(one, { link: true, target: fake.away![one], away: fake.away![one] }))),
    "files.skim": async ({ paths }: any) => paths.map((path: string) => ({ path, print: "1", files: 1, partial: false, hits: [] })),
    "files.read": async ({ path, as, mask }: any) => {
      asked.push(path);
      if (as === "header") return { text: `---\nname: a\ndescription: b\n${fake.skills[path.slice(0, -9)]}\n---\n`, data: { fields: { description: `${path.split("/").at(-2)} 的说明`, "allowed-tools": fake.skills[path.slice(0, -9)]!.split(": ")[1] } } };
      if (!as) return { text: "原文在这里" };
      return mask && fake.files[full(path)] ? { data: fake.files[full(path)] } : gone(path);
    },
  };
}
async function start(command: string, found: Fake | null, input: object | null = null) {
  const asked: string[] = [];
  const [opened, copied, revealed]: [any[], string[], string[]] = [[], [], []];
  const saved = new Map<string, string>();
  const handlers = {
    "tool.ready": null, "ui.set": null, "ui.window": null, "ui.key": null, "ui.toast": null, "settings.all": {}, "settings.list": [], "commands.hotkeyList": [],
    "ui.open": async (data: any) => void opened.push(data), "clipboard.write": async ({ text }: any) => void copied.push(text), "files.reveal": async ({ path }: any) => (revealed.push(path), true), "files.pick": ["/w/shop"],
    "db.run": async (steps: any) => steps.map(({ sql, params }: any) => { if (sql.startsWith("INSERT")) saved.set(params[0], params[1]); return sql.startsWith("SELECT") && saved.has(params[0]) ? [{ value: saved.get(params[0]) }] : []; }),
    ...(found ? atlasOf(found, asked) : { "files.list": async () => { throw new Error("程序没有启动"); }, "files.read": async () => { throw new Error("程序没有启动"); } }),
  };
  const it = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 1060, height: 700, host: { handlers } } as never);
  await it.wait(50);
  await it.host.send("run", { command, input } as never);
  await it.wait(300);
  return { it, asked, opened, copied, revealed, saved };
}
const row = (name: string) => `role:button[/^${name}，/]`;

test("先给要看一眼的；点开看原因和原文；知道了就不再列", async () => {
  const { it, asked, saved } = await start("desk", FULL);
  expect(it.count(row("deploy"))).toBe(1);
  expect(it.count(row("notes"))).toBe(0);
  await it.press(row("deploy"));
  await it.wait(100);
  await it.waitFor("SKILL.md 第 4 行");
  await it.waitFor("原文在这里");
  expect(asked.at(-1)).toBe("/u/.claude/skills/deploy/SKILL.md");
  await it.press("label:标为已查看");
  await it.wait(100);
  expect(it.count("role:radio[待查看 1]")).toBe(1);
  expect(saved.get("quiet")).toContain("tools");
});
test("Codex 那处照实说文档没写；MCP 只说密钥写在哪", async () => {
  const { it } = await start("desk", FULL);
  await it.press("role:radio[技能 2]");
  expect(it.count("role:button[notes，notes 的说明，Codex：可能会读取，官方文档未说明]")).toBe(1);
  await it.press("role:radio[MCP 1]");
  await it.press(row("github"));
  await it.wait(50);
  await it.waitFor("密钥直接写在请求头中，内容不显示");
});
test("一家都没装、没读成，都有话说", async () => {
  const none = await start("desk", { skills: {}, files: {} });
  await none.it.waitFor("没有找到编程助手");
  const failed = await start("desk", null);
  await failed.it.waitFor("读取失败");
  expect(failed.it.count("label:重试")).toBe(1);
});
test("设置里加了项目，就带着它再读一次", async () => {
  const { it, asked } = await start("settings", FULL);
  expect(asked).not.toContain("/w/shop/.mcp.json");
  await it.press("label:添加项目…");
  await it.wait(200);
  expect(asked).toContain("/w/shop/.mcp.json");
});
test("连到别处的技能：说清楚，给个按钮去选；不当成坏的", async () => {
  const { it } = await start("desk", { skills: {}, files: {}, away: { "/u/.claude/skills/far": "/dev/far" } });
  await it.press(row("far"));
  await it.wait(100);
  await it.waitFor("位于其他位置，尚未允许 Atlas 读取");
  expect(it.count("label:选择文件夹")).toBe(1);
  expect(it.count("role:button[/坏了/]")).toBe(0);
});
