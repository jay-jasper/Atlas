import { expect, open, test } from "nsh/test";
import { parseKeys } from "../shared/keys";
import manifest from "./atlas.json";
import { excuse, search } from "./commands";
import { spell } from "./spell";

const FIRST = { on: false, middle: "none", front: "forward", rear: "back", linear: false, bounce: "0", skip: [], wheel: false, smooth: true, speed: "60", wheelSkip: [] };
async function start(settings: object = {}, before: Record<string, unknown> = {}, more: object = {}, os = "macos") {
  const said: [string, any][] = [];
  const kept = new Map(Object.entries(before).map(([name, value]) => [name, JSON.stringify(value)]));
  let job = "";
  const handlers = {
    "tool.ready": null, "tool.problem": null, "ui.set": null, "ui.window": null, "ui.toast": async (data: any) => (said.push(["toast", data.text]), null), "ui.card": async () => (said.push(["card", null]), null), "settings.all": { ...FIRST, ...settings }, "settings.apps": [], "commands.hotkeyList": [],
    "settings.set": async (data: unknown) => (said.push(["set", data]), null),
    "input.mouse": async ({ job: id, ...data }: any) => { job = id; said.push(["start", "mouse"], ["now", data]); return null; },
    "job.tell": async ({ data }: any) => (said.push(["now", data]), true),
    "job.stop": async () => (said.push(["stop", "mouse"]), null),
    "input.mice": [{ key: "1:2", name: "办公室的鼠标" }], "apps.all": [{ id: "a.draw", name: "画图", icon: "" }],
    "db.run": (steps: any) => steps.map(({ sql, params = [] }: any) => {
      if (sql.startsWith("INSERT")) kept.set(params[0], params[1]);
      return sql.startsWith("SELECT") && kept.has(params[0]) ? [{ value: kept.get(params[0]) }] : [];
    }),
    ...more,
  };
  const app = await open("./App.tsx", { platform: os, locale: "zh-CN", width: 1000, height: 700, host: { handlers } } as never);
  await app.wait(80);
  const of = (name: string) => said.filter(([one]) => one === name).map(([, data]) => data);
  const change = async (next: object) => { await app.host.send("settings", { ...FIRST, ...settings, ...next } as never); await app.wait(60); };
  const line = async (say: object) => { await app.host.send("job", { id: job, what: { say } } as never); await app.wait(60); };
  const end = async (ended: string) => { await app.host.send("job", { id: job, what: { ended } } as never); await app.wait(60); };
  return { app, of, change, line, end, kept: (name: string) => JSON.parse(kept.get(name) ?? "null") };
}

const NOTHING = { buttons: {}, backIn: {}, skip: [], learn: false, bounce: 0, straight: false, speeds: {} };
test("刚装好两样都关着，不听鼠标；开一样只管一样，两样一起听，都关了就停", async () => {
  const { of, change } = await start();
  expect(of("start")).toEqual([]);
  await change({ wheel: true });
  expect(of("now").at(-1)).toEqual({ ...NOTHING, wheel: { smooth: true, step: 60, natural: {}, skip: [] } });
  await change({ wheel: true, on: true, linear: true });
  expect(of("start")).toEqual(["mouse"]);
  expect(of("now").at(-1)).toEqual({ ...NOTHING, buttons: { "2": "none", "3": "back", "4": "forward" }, straight: true, wheel: { smooth: true, step: 60, natural: {}, skip: [] } });
  await change({ on: true });
  expect([of("now").at(-1).wheel, of("stop")]).toEqual([null, []]);
  await change({});
  expect(of("stop")).toEqual(["mouse"]);
});
test("停了以后设置一变就再听；按 ⌃⌥⌘⎋ 停的，开关也关掉", async () => {
  const { of, end, change } = await start({ on: true });
  await end("failed:restarted");
  expect(of("toast").length).toBe(1);
  await change({ on: true, linear: true });
  expect(of("start").length).toBe(2);
  await end("failed:escaped");
  expect(of("set")).toEqual([{ id: "on", value: false }]);
  await change({});
  expect([of("start").length, of("stop")]).toEqual([2, []]);
});
test("两条命令各换各的", async () => {
  const { app, of } = await start({ wheel: true });
  for (const command of ["toggle", "scroll"]) await app.host.send("run", { command, input: null });
  await app.waitUntil(() => of("set").length === 2);
  expect(of("set")).toEqual([{ id: "on", value: true }, { id: "wheel", value: false }]);
});
test("窗口：开关、远近都存；没选过方向的鼠标跟着系统", async () => {
  const { app, of } = await start();
  await app.host.send("run", { command: "setup", input: null });
  await app.waitFor("办公室的鼠标 的方向");
  await app.press("role:switch[平滑滚动]");
  await app.press("role:radio[远]");
  expect(of("set")).toEqual([{ id: "wheel", value: true }, { id: "speed", value: "100" }]);
});
test("快捷键、速度、连点、后退的发法都告诉程序，键用系统的编号", async () => {
  const { app, of, change } = await start({ on: true, middle: "keys", bounce: "70" }, { combos: { middle: { key: 40, flags: 1 << 20 } }, speeds: { "1:2": 1.5 }, ways: { "a.draw": "swipe" } });
  const { buttons, speeds, bounce, backIn } = of("now").at(-1);
  expect([buttons["2"], speeds, bounce, backIn]).toEqual([{ send: { key: 40, flags: 1 << 20 } }, { "1:2": 1.5 }, 70, { "a.draw": "swipe" }]);
  await app.host.send("run", { command: "setup", input: null });
  await app.waitFor("默认速度的 1.5 倍");
  expect(app.shows("现在：过滤连点、已更改后退和前进")).toBe(true);
  await app.press("label:办公室的鼠标 恢复默认速度");
  await app.waitUntil(() => !Object.keys(of("now").at(-1).speeds).length);
  await app.press("label:连点、后退前进和例外");
  await app.waitFor("画图");
  await app.press("role:radio[关]");
  expect(of("set")).toEqual([{ id: "bounce", value: "0" }]);
  await app.press("label:移除 画图");
  await app.waitUntil(() => !Object.keys(of("now").at(-1).backIn).length);
  await change({ on: false });
});
test("录好的快捷键能写回录键框认的样子", () => {
  for (const text of ["cmd+shift+k", "ctrl+left", "alt+space", "cmd+backspace", "f5"]) expect(parseKeys(spell(parseKeys(text)!))).toEqual(parseKeys(text));
});

const LOCK = { command: "atlas.syscmd/lock", title: "锁屏", tool: "系统命令" };
const ALL = [{ id: "atlas.awake/toggle", title: "保持唤醒", tool: "保持唤醒" }, { id: LOCK.command, title: "锁屏", tool: "系统命令" }, { id: "atlas.syscmd/sleep", title: "睡眠", tool: "系统命令" }];
const others = (ran: string[], list = ALL) => ({ "tools.list": async () => (ran.push("list"), list), "tools.run": async ({ command }: any) => (ran.push(command), list.some((c) => c.id === command)) });

test("清单里三个键都能选“运行一条命令”，也写明要这项权限", () => {
  for (const id of ["middle", "front", "rear"]) expect((manifest.settings.find((s) => s.id === id) as any).options.some((o: any) => o.value === "run")).toBe(true);
  expect(Boolean(manifest.permissions["tools.run"])).toBe(true);
});
test("找命令：命令名开头对上的在前，工具名也认，几个词都要有", () => {
  const ids = (text: string) => search(ALL, text).map((c) => c.id.split("/")[1]);
  expect([ids("系统"), ids("系统 睡"), ids("唤醒"), ids("没有"), ids(" ").length]).toEqual([["lock", "sleep"], ["sleep"], ["toggle"], [], 3]);
});
test("没做成的每种原因，都说出是哪个键、哪条命令", () => {
  for (const why of ["gone", "broken", "denied", "failed"] as const) expect(excuse("中键", LOCK, why)).toContain("中键未能运行“锁屏”");
  expect(excuse("第 6 个按键", null, "empty")).toContain("第 6 个按键尚未设置命令");
});
test("按了键就运行选好的那条；工具卸了、停住了、没给权限，都说清楚", async () => {
  const ran: string[] = [];
  const set = { on: true, middle: "run", rear: "run" };
  const { of, line } = await start(set, { runs: { middle: LOCK }, more: { 5: "run" } }, others(ran));
  expect([of("now").at(-1).buttons, ran]).toEqual([{ "2": "tell", "3": "tell", "4": "forward", "5": "tell" }, []]);
  await line({ button: 2 });
  expect([ran, of("toast")]).toEqual([[LOCK.command], []]);
  await line({ button: 3 });
  await line({ button: 5 });
  expect(of("toast").map((t) => t.slice(0, 8))).toEqual(["后侧键尚未设置命", "第 6 个按键尚"]);
  const gone = await start(set, { runs: { middle: LOCK } }, others([], ALL.slice(0, 1)));
  await gone.line({ button: 2 });
  expect(gone.of("toast")).toEqual([excuse("中键", LOCK, "gone")]);
  const broken = await start(set, { runs: { middle: LOCK } }, { ...others([]), "tools.run": false });
  await broken.line({ button: 2 });
  expect(broken.of("toast")).toEqual([excuse("中键", LOCK, "broken")]);
  const no = await start(set, { runs: { middle: LOCK } }, { "tools.run": async () => { throw new Error("denied:tools.run"); } });
  await no.line({ button: 2 });
  expect(no.of("toast")).toEqual([excuse("中键", LOCK, "denied")]);
});
test("窗口：没用到就不问有哪些命令；按一下就加一个键，只等这一下", async () => {
  const ran: string[] = [];
  const { app, of, line, kept } = await start({ on: true }, {}, others(ran));
  await app.host.send("run", { command: "setup", input: null });
  await app.waitFor("更多按键");
  expect(ran).toEqual([]);
  await app.press("label:添加按键");
  await app.waitUntil(() => of("now").at(-1).learn);
  await line({ learned: 5 });
  await app.waitFor("第 6 个按键");
  expect([kept("more"), of("now").at(-1).learn]).toEqual([{ 5: "none" }, false]);
});
test("窗口：打字找，回车选；没打字时回车什么都不选；Esc 收起；不在了的写明", async () => {
  const { app, kept } = await start({ on: true, middle: "run" }, { runs: { rear: LOCK } }, others([]));
  await app.host.send("run", { command: "setup", input: null });
  await app.press("label:选择命令…");
  await app.waitFor("睡眠");
  await app.submit("id:command");
  await app.wait(60);
  expect([kept("runs").middle, app.shows("睡眠")]).toEqual([undefined, true]);
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("睡眠"));
  await app.press("label:选择命令…");
  await app.waitFor("睡眠");
  await app.type("id:command", "睡");
  await app.waitUntil(() => !app.shows("锁屏"));
  await app.submit("id:command");
  await app.waitUntil(() => Boolean(kept("runs").middle));
  expect(kept("runs").middle).toEqual({ command: "atlas.syscmd/sleep", title: "睡眠", tool: "系统命令" });
  const gone = await start({ on: true, middle: "run" }, { runs: { middle: LOCK } }, others([], ALL.slice(0, 1)));
  await gone.app.host.send("run", { command: "setup", input: null });
  await gone.app.waitFor("暂不可用，“系统命令”未安装或已关闭");
});
test("Windows 上没有“看这个应用的窗口”和加键，后退写成 Alt 加方向键", async () => {
  const { app } = await start({ on: true }, { ways: { "a.draw": "keys" } }, {}, "windows");
  await app.host.send("run", { command: "setup", input: null });
  await app.waitFor("办公室的鼠标 的方向");
  expect([app.shows("添加按键"), app.shows("⌘")]).toEqual([false, false]);
  await app.press("label:连点、后退前进和例外");
  await app.waitFor("按 Alt 和左右方向键");
});
