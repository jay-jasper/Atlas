import { expect, open, test } from "nsh/test";
import { parseKeys } from "../shared/keys";
import manifest from "./atlas.json";
import { excuse, search } from "./commands";
import { spell } from "./spell";

const FIRST = { on: false, middle: "none", front: "forward", rear: "back", linear: false, bounce: "0", skip: [], wheel: false, smooth: true, speed: "60", wheelSkip: [] };
async function start(settings: object = {}, before: Record<string, unknown> = {}, more: object = {}) {
  const said: [string, any][] = [];
  const kept = new Map(Object.entries(before).map(([name, value]) => [name, JSON.stringify(value)]));
  let count = 0;
  const handlers = {
    "tool.ready": null, "tool.problem": null, "ui.set": null, "ui.window": null, "ui.toast": async (data: any) => (said.push(["toast", data.text]), null), "ui.card": async () => (said.push(["card", null]), null), "settings.all": { ...FIRST, ...settings }, "settings.apps": [], "commands.hotkeyList": [],
    "settings.set": async (data: unknown) => (said.push(["set", data]), null),
    "program.start": async (data: any) => (said.push(["start", data.name]), ++count),
    "program.write": async (data: any) => (said.push(["write", JSON.parse(data.text)]), true),
    "program.stop": async (data: any) => (said.push(["stop", data.id]), null),
    "program.run": async ({ args }: any) => ({ code: 0, err: "", out: JSON.stringify(args[0] === "apps" ? [{ id: "a.draw", name: "画图", icon: "" }] : [{ key: "1:2", name: "办公室的鼠标" }]) }),
    "db.run": (steps: any) => steps.map(({ sql, params = [] }: any) => {
      if (sql.startsWith("INSERT")) kept.set(params[0], params[1]);
      return sql.startsWith("SELECT") && kept.has(params[0]) ? [{ value: kept.get(params[0]) }] : [];
    }),
    ...more,
  };
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 1000, height: 700, host: { handlers } } as never);
  await app.wait(80);
  const of = (name: string) => said.filter(([one]) => one === name).map(([, data]) => data);
  const change = async (next: object) => { await app.host.send("settings", { ...FIRST, ...settings, ...next } as never); await app.wait(60); };
  const line = async (data: object) => { await app.host.send("program.line", { id: count, line: JSON.stringify(data) } as never); await app.wait(60); };
  return { app, of, change, line, kept: (name: string) => JSON.parse(kept.get(name) ?? "null") };
}

test("刚装好两样都关着，不运行程序；开一样只管一样，两样共用一个程序，都关了就停", async () => {
  const { of, change } = await start();
  expect(of("start")).toEqual([]);
  await change({ wheel: true });
  expect(of("write").at(-1)).toEqual({ buttons: null, wheel: { smooth: true, speed: 60, natural: {}, skip: [] } });
  await change({ wheel: true, on: true, linear: true });
  expect(of("start")).toEqual(["mouse"]);
  expect(of("write").at(-1).buttons).toEqual({ map: { "2": "none", "3": "back", "4": "forward" }, keys: {}, linear: true, speeds: {}, bounce: 0, ways: {}, skip: [], learn: false });
  await change({ on: true });
  expect([of("write").at(-1).wheel, of("stop")]).toEqual([null, []]);
  await change({});
  expect(of("stop")).toEqual([1]);
});
test("程序意外重启以后，再说一遍设置", async () => {
  const { app, of } = await start({ on: true });
  const before = of("write").length;
  await app.host.send("program.end", { id: 1, code: 9, err: "" } as never);
  await app.waitUntil(() => of("start").length === 2);
  await app.host.send("program.line", { id: 2, line: '{"ready":true}' } as never);
  await app.waitUntil(() => of("write").length > before);
  expect(of("write").at(-1).buttons.map["3"]).toBe("back");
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
  const { map, keys, speeds, bounce, ways } = of("write").at(-1).buttons;
  expect([map["2"], keys, speeds, bounce, ways]).toEqual(["keys", { "2": { key: 40, flags: 1 << 20 } }, { "1:2": 1.5 }, 70, { "a.draw": "swipe" }]);
  await app.host.send("run", { command: "setup", input: null });
  await app.waitFor("原来的 1.5 倍");
  expect(app.shows("现在：滤掉连点、改过后退前进")).toBe(true);
  await app.press("label:办公室的鼠标 改回原来的速度");
  await app.waitUntil(() => !Object.keys(of("write").at(-1).buttons.speeds).length);
  await app.press("label:连点、后退前进和例外");
  await app.waitFor("画图");
  await app.press("role:radio[关]");
  expect(of("set")).toEqual([{ id: "bounce", value: "0" }]);
  await app.press("label:去掉 画图");
  await app.waitUntil(() => !Object.keys(of("write").at(-1).buttons.ways).length);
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
  for (const why of ["gone", "broken", "denied", "failed"] as const) expect(excuse("中键", LOCK, why)).toContain("中键没能运行“锁屏”");
  expect(excuse("第 6 个键", null, "empty")).toContain("第 6 个键还没选命令");
});
test("按了键就运行选好的那条；工具卸了、停住了、没给权限，都说清楚", async () => {
  const ran: string[] = [];
  const set = { on: true, middle: "run", rear: "run" };
  const { of, line } = await start(set, { runs: { middle: LOCK }, more: { 5: "run" } }, others(ran));
  expect([of("write").at(-1).buttons.map, ran]).toEqual([{ "2": "run", "3": "run", "4": "forward", "5": "run" }, []]);
  await line({ run: 2 });
  expect([ran, of("toast")]).toEqual([[LOCK.command], []]);
  await line({ run: 3 });
  await line({ run: 5 });
  expect(of("toast").map((t) => t.slice(0, 8))).toEqual(["靠后的侧键还没选", "第 6 个键还没"]);
  const gone = await start(set, { runs: { middle: LOCK } }, others([], ALL.slice(0, 1)));
  await gone.line({ run: 2 });
  expect(gone.of("toast")).toEqual([excuse("中键", LOCK, "gone")]);
  const broken = await start(set, { runs: { middle: LOCK } }, { ...others([]), "tools.run": false });
  await broken.line({ run: 2 });
  expect(broken.of("toast")).toEqual([excuse("中键", LOCK, "broken")]);
  const no = await start(set, { runs: { middle: LOCK } }, { "tools.run": async () => { throw new Error("denied:tools.run"); } });
  await no.line({ run: 2 });
  expect(no.of("toast")).toEqual([excuse("中键", LOCK, "denied")]);
});
test("窗口：没用到就不问有哪些命令；按一下就加一个键，只等这一下", async () => {
  const ran: string[] = [];
  const { app, of, line, kept } = await start({ on: true }, {}, others(ran));
  await app.host.send("run", { command: "setup", input: null });
  await app.waitFor("更多的键");
  expect(ran).toEqual([]);
  await app.press("label:加一个键");
  await app.waitUntil(() => of("write").at(-1).buttons.learn);
  await line({ learned: 5 });
  await app.waitFor("第 6 个键");
  expect([kept("more"), of("write").at(-1).buttons.learn]).toEqual([{ 5: "none" }, false]);
});
test("窗口：打字找，回车选；没打字时回车什么都不选；Esc 收起；不在了的写明", async () => {
  const { app, kept } = await start({ on: true, middle: "run" }, { runs: { rear: LOCK } }, others([]));
  await app.host.send("run", { command: "setup", input: null });
  await app.press("label:选一条命令");
  await app.waitFor("睡眠");
  await app.submit("id:command");
  await app.wait(60);
  expect([kept("runs").middle, app.shows("睡眠")]).toEqual([undefined, true]);
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("睡眠"));
  await app.press("label:选一条命令");
  await app.waitFor("睡眠");
  await app.type("id:command", "睡");
  await app.waitUntil(() => !app.shows("锁屏"));
  await app.submit("id:command");
  await app.waitUntil(() => Boolean(kept("runs").middle));
  expect(kept("runs").middle).toEqual({ command: "atlas.syscmd/sleep", title: "睡眠", tool: "系统命令" });
  const gone = await start({ on: true, middle: "run" }, { runs: { middle: LOCK } }, others([], ALL.slice(0, 1)));
  await gone.app.host.send("run", { command: "setup", input: null });
  await gone.app.waitFor("现在用不了，“系统命令”没装或者关了");
});
