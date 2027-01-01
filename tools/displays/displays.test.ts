import type { Display } from "atlas-sdk";
import { type FakeOptions, fake } from "atlas-sdk/test";
import { expect, open, test } from "nsh/test";
import manifest from "./atlas.json";
import { barNow, menuOf } from "./bar";
import { move, place, spread, where } from "./together";

const three: Display[] = [
  { key: "a", name: "内建", inside: true, how: "system", values: { light: 0.5, dark: 0 }, bottom: 0.0625, low: 0.1125 },
  { key: "b", name: "外接", inside: false, how: "channel", values: { light: 0.5, dark: 0, contrast: 0.7, volume: 0.4 }, bottom: 0, low: 0.005 },
  { key: "c", name: "旧的", inside: false, how: "soft", values: { light: 1 }, bottom: 0, low: 0.005 },
];
const withB = (values: Display["values"]) => three.map((d) => (d.key === "b" ? { ...d, values: { ...d.values, ...values } } : d));

/** 全是假的：不碰真的显示器。`first` 是上次存下的。 */
async function start({ bar = true, first = {}, platform = "macos", ...options }: FakeOptions & { bar?: boolean; first?: Record<string, unknown>; platform?: string } = {}) {
  let job = "";
  const kept: Record<string, unknown> = { ...first };
  const atlas = fake({
    manifest, "displays.open": (data: any) => { job = data.job; return null; }, "job.tell": true, "ui.open": null,
    "db.run": (steps: { sql: string; params?: string[] }[]) => steps.map(({ sql, params = [] }) => {
      if (sql.startsWith("INSERT")) kept[params[0]!] = JSON.parse(params[1]!);
      return sql.startsWith("SELECT value") && kept[params[0]!] !== undefined ? [{ value: JSON.stringify(kept[params[0]!]) }] : [];
    }),
    ...options,
  });
  const app = await open("./App.tsx", { platform, locale: "zh-CN", width: 800, height: 440, host: { ...atlas.host, params: { chinese: true, bar } } } as never);
  await app.wait(80);
  const send = async (name: string, data: unknown = null) => { await app.host.send(name, data as never); await app.wait(50); };
  const told = () => atlas.calls("job.tell").map((one) => one.data);
  return {
    app, atlas, kept, send, told, run: (command: string) => send("run", { command, input: null }), says: (say: object) => send("job", { id: job, what: { say } }), end: (ended: string) => send("job", { id: job, what: { ended } }),
    did: () => told().filter((one) => one.do), nudges: () => told().filter((one) => one.do === "nudge").map((one) => one.up), shown: () => atlas.calls("menuBar.set").at(-1), menu: () => atlas.calls("menuBar.menu").at(-1)?.items as any[],
    glance: () => send("bar", { which: "", icon: { x: 900, y: 0, width: 30, height: 24 }, screen: { x: 0, y: 0, width: 1440, height: 900 } }),
  };
}

test("照存下的打开，开关默认全关；改了设置跟着变；亮度命令调鼠标所在的那块", async () => {
  const { atlas, told, run, did, send } = await start({ first: { chosen: { b: { light: 0.3 } }, apart: ["c"] } });
  expect(atlas.calls("displays.open")).toEqual([{ remembered: { b: { light: 0.3 } }, watch: false, keys: false, volume: false, follow: false, apart: ["c"] }]);
  await run("brighter");
  await run("dimmer");
  await run("restore");
  expect(did()).toEqual([{ do: "nudge", up: true }, { do: "nudge", up: false }, { do: "restore" }]);
  await send("settings", { follow: true, volume: true });
  expect(told().at(-1)).toEqual({ watch: false, keys: false, volume: true, follow: true, apart: ["c"] });
  await run("show"); // 有人看着才盯内建屏
  expect(told().at(-1)).toMatchObject({ watch: true });
});
test("列出每块有的几样；拖滑块先改界面再发，离了底就收掉压暗", async () => {
  const { app, run, says, did } = await start();
  await run("show");
  expect(app.shows("正在连接显示器")).toBe(true);
  await says({ displays: [] });
  expect(app.shows("未找到显示器")).toBe(true);
  await says({ displays: withB({ light: 0, dark: 0.5 }) });
  expect(["内建 亮度", "内建 音量", "外接 亮度", "外接 额外调暗", "外接 对比度", "外接 音量", "旧的 亮度"].map((name) => app.count(`label:${name}`))).toEqual([1, 0, 1, 1, 1, 1, 1]);
  await app.drag("label:外接 亮度", { x: 30, y: 0 });
  await app.wait(50);
  const last = did().at(-1);
  expect([last.do, Object.keys(last.all), last.all.b.light > 0.005, app.count("label:外接 额外调暗")]).toEqual(["change", ["b"], true, 0]);
});
test("停手以后存下来，和原来存的并在一起，重开时照着给", async () => {
  const { kept, says } = await start({ first: { chosen: { b: { contrast: 0.7 }, z: { light: 1 } } } });
  await says({ remember: { b: { light: 0.3 } } });
  expect(kept.chosen).toEqual({ b: { contrast: 0.7, light: 0.3 }, z: { light: 1 } });
  const again = await start({ first: kept });
  expect(again.atlas.calls("displays.open")[0].remembered).toEqual(kept.chosen);
});
test("排除的不在同步调节里，也不跟内建屏", async () => {
  const { app, kept, told, run, says } = await start();
  await run("show");
  await says({ displays: three });
  await app.press("role:checkbox[同步调节 旧的]");
  await app.wait(60);
  expect([told().at(-1).apart, kept.apart]).toEqual([["c"], ["c"]]);
  await app.press("role:checkbox[同步调节 外接]");
  await app.wait(60);
  // 只剩一块，就没有“同步”了
  expect(app.count("label:同时调节所有显示器的亮度")).toBe(0);
});
test("到底了才有额外调暗，压着时能恢复", async () => {
  const { app, run, says, did } = await start();
  await run("show");
  await says({ displays: three });
  expect([app.count("label:外接 额外调暗"), app.count("role:button[恢复亮度]")]).toEqual([0, 0]);
  await says({ displays: withB({ light: 0, dark: 0.5 }) });
  expect(app.count("label:外接 额外调暗")).toBe(1);
  await app.press("role:button[恢复亮度]");
  await app.wait(40);
  expect(did()).toEqual([{ do: "restore" }]);
});
test("断了、没给权限都说明白，下次用到再开", async () => {
  const { app, atlas, run, says, end, shown } = await start();
  await says({ displays: three });
  await end("failed:broken");
  await run("show");
  expect([atlas.calls("displays.open").length, app.shows("正在连接显示器")]).toEqual([2, true]);
  expect(shown().parts).toBe(undefined);
  await says({ displays: three });
  expect(app.count("label:外接 亮度")).toBe(1);

  const none = await start({ permissions: [] });
  await none.run("show");
  expect([none.app.shows("无法控制显示器"), none.shown().tip.length > 0, none.app.count("label:外接 亮度")]).toEqual([true, true, 0]);
});

test("图标：没放不画；压着时有月亮；会自己变的内建屏不写数字", async () => {
  const off = await start({ bar: false });
  await off.says({ displays: three });
  expect([off.atlas.calls("menuBar.set"), off.atlas.calls("menuBar.menu")]).toEqual([[], []]);
  const { says, shown } = await start();
  expect(shown()).toEqual({ tip: "正在连接显示器" });
  await says({ displays: three });
  expect(shown()).toEqual({ tip: "外接  亮度 50%\n旧的  亮度 100%" });
  await says({ displays: withB({ light: 0, dark: 0.25 }) });
  expect([shown().parts, shown().small, shown().tip]).toEqual([[{ icon: "assets/bar.svg" }, { symbol: "moon.fill" }], { symbol: "moon.fill" }, "外接  额外调暗 25%\n旧的  亮度 100%"]);
  expect([barNow([], "").tip, barNow([three[0]!], "").tip, barNow(null, "没有权限").tip]).toEqual(["未找到显示器", "在图标上滚动可调节亮度", "没有权限"]);
});
test("滚轮一格一格走，滚猛了不会停不下来，换方向马上算；没找到屏时不动也不弹提示", async () => {
  const { app, atlas, send, says, nudges } = await start();
  await send("barScroll", { steps: 1 });
  expect(nudges()).toEqual([]);
  await says({ displays: three });
  await send("barScroll", { steps: 1 });
  await app.wait(80);
  expect(nudges()).toEqual([true]);
  await send("barScroll", { steps: 5 });
  await app.wait(400);
  expect(nudges()).toEqual([true, true, true, true]);
  await send("barScroll", { steps: -1 });
  await app.wait(80);
  expect(nudges().slice(4)).toEqual([false]);
  await says({ none: true });
  expect(atlas.toasts()).toEqual([]);
  // 命令做的要说
  await send("run", { command: "brighter", input: null });
  await says({ none: true });
  expect(atlas.toasts()).toEqual(["未找到显示器，请几秒后重试"]);
});
test("中键恢复；右键菜单每项有图标，能开关跟随", async () => {
  const { atlas, send, says, did, menu } = await start();
  await says({ displays: three });
  await send("barMiddle", {});
  expect(did()).toEqual([{ do: "restore" }]);
  expect(menu().every((one) => one === "-" || one.symbol || one.icon)).toBe(true);
  expect(menu().flatMap((one) => one.command ?? [])).toEqual(["show", "brighter", "dimmer", "restore"]);
  expect(menu().at(-1)).toEqual({ id: "follow", title: "跟随内建显示器的亮度", symbol: "link", on: false });
  await send("barItem", { which: "", id: "follow" });
  expect(atlas.calls("settings.set")).toEqual([{ id: "follow", value: true }]);
  // 只有一种屏，没有谁跟谁
  expect(menuOf([three[1]!], false).some((one) => typeof one === "object" && one.id === "follow")).toBe(false);
});
test("小窗：每块屏一条亮度，有音量的再一条；对比度在更多里", async () => {
  const { app, atlas, glance, says, did } = await start();
  await says({ displays: three });
  await glance();
  await app.waitFor("label:外接 音量");
  expect(["同时调节所有显示器的亮度", "内建 亮度", "外接 亮度", "外接 对比度", "旧的 亮度", "旧的 音量"].map((name) => app.count(`label:${name}`))).toEqual([1, 1, 1, 0, 1, 0]);
  await app.drag("label:外接 音量", { x: 30, y: 0 });
  await app.wait(50);
  expect([Object.keys(did().at(-1).all.b), did().at(-1).all.b.volume > 0.4]).toEqual([["volume"], true]);
  await app.press("role:button[更多…]");
  await app.wait(50);
  expect(atlas.calls("ui.open").at(-1)).toEqual({ command: "show", input: {} });
});
test("小窗：还没找到、断了也有样子，能重新查找", async () => {
  const { app, atlas, glance, says, end } = await start();
  await end("failed:broken");
  await glance();
  // 一打开就再连一次
  await app.waitFor("正在连接显示器，可能需要几秒");
  expect(atlas.calls("displays.open").length).toBe(2);
  await says({ displays: [] });
  await app.press("role:button[重新查找]");
  await app.wait(50);
  expect(atlas.calls("job.tell").at(-1).data).toEqual({ do: "look" });
});
test("亮度键只有 Mac 有：Windows 的设置里不列，那边的说明也不提辅助功能", () => {
  const on = (system: string) => manifest.settings.filter((one) => !("platforms" in one) || (one.platforms as string[]).includes(system));
  expect([on("macos").map((one) => one.id), on("windows").map((one) => one.id)]).toEqual([["follow", "keys", "volume"], ["follow", "volume"]]);
  expect(on("windows").some((one) => one.note.zh.includes("辅助功能"))).toBe(false);
});

const near = (a: number[], b: number[]) => a.length === b.length && a.every((x, n) => Math.abs(x - b[n]!) < 0.001);
const part = (key: string, light: number, bottom = 0) => ({ key, light, bottom });
test("一起调：差距不变，每块都到得了两头", () => {
  expect(near([place([0.4, 0.4]), place([0.3, 0.7]), place([1, 1]), place([0, 0])], [0.4, 0.5, 1, 0])).toBe(true);
  expect(near(spread([0.3, 0.7], place([0.3, 0.7])), [0.3, 0.7])).toBe(true);
  const [a, b] = spread([0.3, 0.7], 0.6) as [number, number];
  expect(near([b - a], [0.4]) && a > 0.3).toBe(true);
  expect([spread([0.3, 0.7, 0.5], 1), spread([0.3, 0.7, 0.5], 0)].map((all) => near(all, [all[0]!, all[0]!, all[0]!]))).toEqual([true, true]);
  expect(near(spread([0.2, 0.9], 1), [1, 1]) && near(spread([0.2, 0.9], 0), [0, 0])).toBe(true);
});
test("推到头再拉回来，差距还在；单独调过就从现在重新算", () => {
  const start = [part("a", 0.3, 0.0625), part("b", 0.7)];
  const down = move(null, start, 0);
  expect(down.out).toEqual({ a: 0.0625, b: 0 });
  const bottom = [part("a", 0.0625, 0.0625), part("b", 0)];
  expect(where(down, bottom)).toBe(0);
  const back = move(down, bottom, 0.5);
  expect(near([back.out.a!, back.out.b!], [0.3, 0.7])).toBe(true);
  const changed = [part("a", 0.5, 0.0625), part("b", 0)];
  expect(near([move(down, changed, where(down, changed)).out.a!], [0.5])).toBe(true);
  expect(near([where(down, [part("a", 0.0625)])], [0.0625])).toBe(true);
});
