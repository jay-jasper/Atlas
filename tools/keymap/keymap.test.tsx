import { expect, open, test } from "nsh/test";

const FIRST = { on: false, caps: true, tap: "caps", hold: "hyper", quit: "off", close: "off", keepIn: "all", keepApps: [], echo: "0" };
async function start(settings: object = {}, kept: Record<string, unknown> = {}, more: object = {}, os = "macos") {
  const said: [string, any][] = [];
  const box = new Map(Object.entries(kept).map(([name, value]) => [name, JSON.stringify(value)]));
  /** 正听着的：哪一件是哪个编号。 */
  const jobs: Record<string, string> = {};
  let fn = false;
  const stays = (name: string) => async ({ job, ...data }: any) => { jobs[name] = job; said.push(["start", name], [name, data]); return null; };
  const nameOf = (id: string) => Object.keys(jobs).find((name) => jobs[name] === id)!;
  const handlers = {
    "tool.ready": null, "tool.problem": null, "ui.set": null, "ui.window": null, "ui.toast": async (data: any) => (said.push(["toast", data.text]), null), "settings.all": { ...FIRST, ...settings }, "commands.hotkeyList": [],
    "settings.set": async (data: unknown) => (said.push(["set", data]), null),
    "input.rules": stays("input.rules"), "input.keyboard": stays("input.keyboard"),
    "job.tell": async ({ id, data }: any) => (said.push([nameOf(id), data]), true),
    "job.stop": async ({ id }: any) => (said.push(["stop", nameOf(id)]), null),
    "input.fnKeys": async () => fn, "input.setFnKeys": async ({ on }: any) => (said.push(["fn", on]), (fn = on)),
    "apps.all": [{ id: "a.notes", name: "备忘录", icon: "" }], "apps.open": async ({ id }: any) => (said.push(["open", id]), true),
    "db.run": (steps: any) => steps.map(({ sql, params = [] }: any) => {
      if (sql.startsWith("INSERT")) box.set(params[0], params[1]);
      return sql.startsWith("SELECT") && box.has(params[0]) ? [{ value: box.get(params[0]) }] : [];
    }),
    ...more,
  };
  const app = await open("./App.tsx", { platform: os, locale: "zh-CN", width: 1060, height: 740, host: { handlers } } as never);
  await app.wait(80);
  const of = (name: string) => said.filter(([one]) => one === name).map(([, data]) => data);
  const run = async (command: string) => { await app.host.send("run", { command, input: null }); await app.wait(60); };
  const change = async (next: object) => { await app.host.send("settings", { ...FIRST, ...settings, ...next } as never); await app.wait(60); };
  const say = async (name: string, what: object) => { await app.host.send("job", { id: jobs[name], what: { say: what } } as never); await app.wait(60); };
  /** 用户按了 ⌃⌥⌘⎋，听着的全停了。 */
  const escape = async () => { for (const id of Object.values(jobs)) await app.host.send("job", { id, what: { ended: "failed:escaped" } } as never); await app.wait(60); };
  return { app, of, run, change, say, escape, kept: (name: string) => JSON.parse(box.get(name) ?? "null") };
}
const SWAP = { app: "", from: { key: 40, flags: 1 << 20 }, to: { key: 40, flags: 1 << 18 } };

const NONE = { cut: false, rename: false };
const Q = (then: object, apps?: object) => ({ id: "quit", when: { keys: { key: 12, flags: 1 << 20, letter: "q" }, ...(apps ? { apps } : {}) }, then });

test("只换 F1、F2 的人：不听键盘，跑一下就走", async () => {
  const { of, run } = await start();
  await run("fn");
  await run("fn");
  expect([of("start"), of("fn")]).toEqual([[], [true, false]]);
  expect(of("toast").map((text: string) => text.slice(0, 9))).toEqual(["F1、F2 现在是", "F1、F2 现在调"]);
});
test("打开映射才听，带上记着的；关了就停；⌃⌥⌘⎋ 停用以后开关也关掉", async () => {
  const { app, of, change, escape } = await start({}, { apps: { 40: "a.notes" }, swaps: [SWAP] });
  expect(of("start")).toEqual([]);
  await change({ on: true });
  expect(of("input.keyboard")).toEqual([{ caps: { tap: "caps", hold: "hyper", keys: [40] }, repeats: 0, finder: NONE }]);
  expect(of("input.rules")).toEqual([{ rules: [{ id: "⌘K ", when: { keys: SWAP.from }, then: { send: SWAP.to } }] }]);
  await change({ on: true, caps: false });
  expect(of("stop")).toEqual(["input.keyboard"]);
  await change({ on: true, tap: "esc" });
  await escape();
  expect(of("set")).toEqual([{ id: "on", value: false }]);
  expect(of("toast").length).toBe(1);
  // 开关还没关好，别的设置变了，也不会又听起来
  const before = of("start").length;
  await change({ on: true, tap: "none" });
  expect(of("start").length).toBe(before);
  await change({});
  await app.wait(120);
  expect(of("start").length).toBe(before);
  const stops = of("stop").length;
  await change({ on: true });
  expect(of("start").length).toBe(before + 2);
  await change({});
  expect(of("stop").slice(stops).sort()).toEqual(["input.keyboard", "input.rules"]);
});
test("只在一个应用里换的键，写明是哪个；换设置不重新听", async () => {
  const { of, change } = await start({ on: true }, { swaps: [{ ...SWAP, app: "a.notes" }] });
  expect(of("input.rules")[0].rules[0].when.apps).toEqual({ only: ["a.notes"] });
  await change({ on: true, hold: "control" });
  expect([of("start").length, of("stop"), of("input.keyboard").at(-1).caps.hold]).toEqual([2, [], "control"]);
});
test("别的工具先占着、别的软件也在改，都说清楚", async () => {
  const { of, say } = await start({ on: true, quit: "hold" }, { swaps: [SWAP] });
  await say("input.rules", { refused: [{ id: "quit", why: "taken", by: "速查" }, { id: "⌘K ", why: "taken", by: "速查" }] });
  await say("input.keyboard", { problem: "failed:karabiner" });
  expect(of("toast")).toEqual(["⌘Q被“速查”先用着，这里没有生效", "⌘K被“速查”先用着，这里没有生效", "Karabiner 正在改键，这里先不改，免得打架"]);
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
  await app.waitUntil(() => of("fn").includes(true));
});
test("只用防误按：不开映射也听，⌃⌥⌘⎋ 把开着的都关掉", async () => {
  const { app, of, run, change, escape } = await start();
  await run("setup");
  await app.press("role:radio[防误按、滤重复字]");
  await app.waitFor("⌘Q 退出应用");
  expect(app.shows("在哪些应用里")).toBe(false);
  await app.press("role:radio[长按] >> nth=0");
  expect(of("set")).toEqual([{ id: "quit", value: "hold" }]);
  await change({ quit: "hold", keepIn: "only", keepApps: ["a.notes"], echo: "50" });
  expect(of("input.rules")).toEqual([{ rules: [Q({ needs: { hold: 0.8 }, say: "按住，退出{app}" }, { only: ["a.notes"] })] }]);
  expect(of("input.keyboard")).toEqual([{ caps: null, repeats: 50, finder: NONE }]);
  await change({ quit: "twice", keepIn: "except", keepApps: ["a.notes"] });
  expect(of("input.rules").at(-1)).toEqual({ rules: [Q({ needs: { twice: 1.5 }, say: "再按一次，退出{app}" }, { not: ["a.notes"] })] });
  expect(of("stop")).toEqual(["input.rules", "input.keyboard"]);
  await change({ quit: "twice", echo: "50" });
  await escape();
  expect(of("set").slice(1)).toEqual([{ id: "quit", value: "off" }, { id: "echo", value: "0" }]);
});

test("访达里的键：打开才听，改了就告诉它，全关了就停；不带起按键映射", async () => {
  const { of, app, run, change } = await start();
  await run("setup");
  await app.press("role:radio[访达里的键]");
  await app.press("label:F2 改名");
  expect(of("set")).toEqual([{ id: "rename", value: true }]);
  await change({ cut: true });
  await change({ cut: true, rename: true });
  await change({});
  const only = (cut: boolean, rename: boolean) => ({ caps: null, repeats: 0, finder: { cut, rename } });
  expect([of("start"), of("input.keyboard"), of("stop")]).toEqual([["input.keyboard"], [only(true, false), only(true, true)], ["input.keyboard"]]);
});

const LOCK = { command: "atlas.syscmd/lock", title: "锁屏", tool: "系统命令" };
test("大写锁定加字母运行命令：选了就不再打开应用；按了就运行，卸了说清楚是哪条", async () => {
  const ran: string[] = [];
  let list = [{ id: LOCK.command, title: LOCK.title, tool: LOCK.tool }];
  const { app, of, run, say, kept } = await start({ on: true }, { apps: { 40: "a.notes", 37: "a.notes" }, runs: { 37: null } }, { "tools.list": async () => list, "tools.run": async ({ command }: any) => (ran.push(command), list.length > 0) });
  const press = (key: number) => say("input.keyboard", { key });
  expect(of("input.keyboard").at(-1).caps.keys).toEqual([37, 40]);
  await press(40);
  expect(of("open")).toEqual(["a.notes"]);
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
test("Windows 上防误按管 Alt+F4；没有访达和 F1、F2 那几样，键名是那边的", async () => {
  const { app, of, run } = await start({ quit: "hold" }, {}, {}, "windows");
  expect(of("input.rules")[0].rules[0].when.keys).toMatchObject({ key: 118, flags: 1 << 19 });
  await run("setup");
  await app.waitFor("id:board");
  expect([app.shows("role:radio[访达里的键]"), app.shows("role:radio[F1 到 F12]"), app.shows("Win"), app.shows("⌘")]).toEqual([false, false, true, false]);
  await app.press("role:radio[防误按、滤重复字]");
  await app.waitFor("Alt+F4 关掉应用");
});
