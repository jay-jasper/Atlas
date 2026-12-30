import { expect, open, test } from "nsh/test";

const FIRST = { on: false, caps: true, tap: "caps", hold: "hyper", quit: "off", close: "off", keepIn: "all", keepApps: [], echo: "0" };
async function start(settings: object = {}, kept: Record<string, unknown> = {}, more: object = {}) {
  const said: [string, any][] = [];
  const box = new Map(Object.entries(kept).map(([name, value]) => [name, JSON.stringify(value)]));
  let count = 0;
  let fn = false;
  const handlers = {
    "tool.ready": null, "tool.problem": null, "ui.set": null, "ui.window": null, "ui.toast": async (data: any) => (said.push(["toast", data.text]), null), "settings.all": { ...FIRST, ...settings }, "commands.hotkeyList": [],
    "settings.set": async (data: unknown) => (said.push(["set", data]), null),
    "program.start": async (data: any) => (said.push(["start", data.name]), ++count),
    "program.write": async (data: any) => (said.push(["write", JSON.parse(data.text)]), true),
    "program.stop": async (data: any) => (said.push(["stop", data.id]), null),
    "program.run": async ({ name, args }: any) => {
      said.push(["run", `${name} ${args[0]}`]);
      if (args[0] === "toggle") fn = !fn;
      return { code: 0, err: "", out: JSON.stringify(name === "fnkey" ? fn : [{ id: "a.notes", name: "备忘录", icon: "" }]) };
    },
    "db.run": (steps: any) => steps.map(({ sql, params = [] }: any) => {
      if (sql.startsWith("INSERT")) box.set(params[0], params[1]);
      return sql.startsWith("SELECT") && box.has(params[0]) ? [{ value: box.get(params[0]) }] : [];
    }),
    ...more,
  };
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 1060, height: 740, host: { handlers } } as never);
  await app.wait(80);
  const of = (name: string) => said.filter(([one]) => one === name).map(([, data]) => data);
  const run = async (command: string) => { await app.host.send("run", { command, input: null }); await app.wait(60); };
  const change = async (next: object) => { await app.host.send("settings", { ...FIRST, ...settings, ...next } as never); await app.wait(60); };
  return { app, of, run, change, kept: (name: string) => JSON.parse(box.get(name) ?? "null") };
}
const SWAP = { app: "", from: { key: 40, flags: 1 << 20 }, to: { key: 40, flags: 1 << 18 } };

test("只换 F1、F2 的人：不运行按键映射，跑一下就走", async () => {
  const { of, run } = await start();
  await run("fn");
  await run("fn");
  expect([of("start"), of("run")]).toEqual([[], ["fnkey toggle", "fnkey toggle"]]);
  expect(of("toast").map((text: string) => text.slice(0, 9))).toEqual(["F1、F2 现在是", "F1、F2 现在调"]);
});
test("打开映射才运行，带上记着的；关了就停；⌃⌥⌘⎋ 停用以后开关也关掉", async () => {
  const { app, of, change } = await start({}, { apps: { 40: "a.notes" }, swaps: [SWAP] });
  expect(of("start")).toEqual([]);
  await change({ on: true });
  expect(of("write").at(-1)).toEqual({ on: true, keep: null, echo: 0, caps: true, tap: "caps", hold: "hyper", apps: { 40: "a.notes" }, runs: [], swaps: [SWAP] });
  await app.host.send("program.line", { id: 1, line: '{"stopped":true}' } as never);
  await app.waitUntil(() => of("set").length === 1);
  expect(of("set")).toEqual([{ id: "on", value: false }]);
  await change({});
  expect(of("stop")).toEqual([1]);
});
test("窗口：点键才有得选；加一条换快捷键，写错了不加；去掉一条", async () => {
  const { app, of, run, kept } = await start({}, { swaps: [SWAP] });
  await run("setup");
  await app.waitFor("id:board");
  expect(app.shows("按住大写锁定，再按")).toBe(false);
  await app.press("label:K");
  await app.waitFor("按住大写锁定，再按");
  await app.type("label:按", "cmd+l");
  await app.type("label:当作", "随便");
  await app.press("label:加上");
  await app.wait(60);
  expect([kept("swaps"), of("toast").length]).toEqual([[SWAP], 1]);
  await app.clear("label:当作");
  await app.type("label:当作", "⌃l");
  await app.press("label:加上");
  await app.waitUntil(() => kept("swaps").length === 2);
  expect(kept("swaps")[1]).toEqual({ app: "", from: { key: 37, flags: 1 << 20 }, to: { key: 37, flags: 1 << 18 } });
  await app.press("label:去掉 ⌘K，所有应用");
  await app.waitUntil(() => kept("swaps").length === 1);
  await app.press("role:radio[F1 到 F12]");
  await app.waitUntil(() => of("run").includes("fnkey toggle"));
});
test("只用防误按：不开映射也运行，⌃⌥⌘⎋ 把开着的都关掉", async () => {
  const { app, of, run, change } = await start();
  await run("setup");
  await app.press("role:radio[防误按、滤重复字]");
  await app.waitFor("⌘Q 退出应用");
  expect(app.shows("在哪些应用里")).toBe(false);
  await app.press("role:radio[长按] >> nth=0");
  expect(of("set")).toEqual([{ id: "quit", value: "hold" }]);
  await change({ quit: "hold", keepIn: "only", keepApps: ["a.notes"], echo: "50" });
  const { on, keep, echo } = of("write").at(-1);
  expect([of("start"), on, keep, echo]).toEqual([["keymap"], false, { quit: "hold", close: "off", place: "only", apps: ["a.notes"] }, 50]);
  await app.host.send("program.line", { id: 1, line: '{"stopped":true}' } as never);
  await app.waitUntil(() => of("set").length === 3);
  expect(of("set").slice(1)).toEqual([{ id: "quit", value: "off" }, { id: "echo", value: "0" }]);
  await change({});
  expect(of("stop")).toEqual([1]);
});

test("访达里的键：打开才启动，改了就告诉它，全关了就停；不带起按键映射", async () => {
  const { of, app, run, change } = await start();
  await run("setup");
  await app.press("role:radio[访达里的键]");
  await app.press("label:F2 改名");
  expect(of("set")).toEqual([{ id: "rename", value: true }]);
  await change({ cut: true });
  await change({ cut: true, rename: true });
  await change({});
  expect([of("start"), of("write"), of("stop")]).toEqual([["finderkeys"], [{ cut: true, rename: false }, { cut: true, rename: true }], [1]]);
});

const LOCK = { command: "atlas.syscmd/lock", title: "锁屏", tool: "系统命令" };
test("大写锁定加字母运行命令：选了就不再打开应用；按了就运行，卸了说清楚是哪条", async () => {
  const ran: string[] = [];
  let list = [{ id: LOCK.command, title: LOCK.title, tool: LOCK.tool }];
  const { app, of, run, kept } = await start({ on: true }, { apps: { 40: "a.notes", 37: "a.notes" }, runs: { 37: null } }, { "tools.list": async () => list, "tools.run": async ({ command }: any) => (ran.push(command), list.length > 0) });
  const press = async (key: number) => { await app.host.send("program.line", { id: 1, line: JSON.stringify({ run: key }) } as never); await app.wait(60); };
  expect(of("write").at(-1).runs).toEqual([37]);
  await press(37);
  expect(of("toast")[0]).toContain("大写锁定加 L 还没选命令");
  await run("setup");
  await app.press("label:L，运行命令，还没选");
  await app.press("label:选一条命令");
  await app.press("label:锁屏，系统命令");
  await app.waitUntil(() => Boolean(kept("runs")[37]));
  expect([kept("runs"), kept("apps")]).toEqual([{ 37: LOCK }, { 40: "a.notes" }]);
  await press(37);
  expect(ran).toEqual([LOCK.command]);
  list = [];
  await press(37);
  expect(of("toast").at(-1)).toContain("大写锁定加 L 没能运行“锁屏”：“系统命令”没装或者关了");
});
