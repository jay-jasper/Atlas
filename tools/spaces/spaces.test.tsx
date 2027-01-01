import type { Space, SpacesNow } from "atlas-sdk";
import { type FakeOptions, fake } from "atlas-sdk/test";
import { expect, open, test } from "nsh/test";
import manifest from "./atlas.json";

const desk = (id: number, number: number, more: Partial<Space> = {}): Space => ({ id, key: `k${id}`, number, full: false, app: "", ...more });
const ALL = [desk(1, 1), desk(5, 0, { full: true, app: "地图" }), desk(7, 2)];
/** 一个假的调度中心，不碰真的桌面。`bar` 是用户放没放图标，`first` 是已经起好的名字。 */
async function start({ bar = true, first = {}, ...options }: FakeOptions & { bar?: boolean; first?: Record<string, string> } = {}) {
  let state: SpacesNow = { now: 1, before: null, spaces: ALL };
  let job = "";
  const kept: Record<string, unknown> = { names: first };
  const atlas = fake({
    manifest, "spaces.list": () => state, "spaces.onChanged": (data: any) => { job = data.job; return null; },
    "spaces.go": ({ to }: { to: number | string }) => {
      const at = state.spaces.findIndex((one) => one.id === state.now);
      if (to === "back" && state.before === null) throw new Error("gone:spaces.back");
      const id = to === "left" ? state.spaces[at - 1]?.id : to === "right" ? state.spaces[at + 1]?.id : to === "back" ? state.before! : Number(to);
      if (id !== undefined && !state.spaces.some((one) => one.id === id)) throw new Error("gone:spaces.space");
      if (id !== undefined && id !== state.now) state = { ...state, now: id, before: state.now };
      return state;
    },
    "db.run": (steps: { sql: string; params?: string[] }[]) => steps.map(({ sql, params = [] }) => {
      if (sql.startsWith("INSERT")) kept[params[0]!] = JSON.parse(params[1]!);
      return sql.startsWith("SELECT value") && kept[params[0]!] ? [{ value: JSON.stringify(kept[params[0]!]) }] : [];
    }),
    ...options,
  });
  const app = await open("./App.tsx", { platform: "macos", width: 800, height: 440, host: { ...atlas.host, params: { chinese: true, bar } } } as never);
  const send = async (name: string, data: unknown = null) => { await app.host.send(name, data as never); await app.wait(60); };
  await app.wait(60);
  const say = (next: Partial<SpacesNow>) => { state = { ...state, ...next }; return send("job", { id: job, what: { say: state } }); };
  if (job) await say({});
  return {
    app, atlas, kept, send, say, end: (why: string) => send("job", { id: job, what: { ended: why } }), elsewhere: (next: SpacesNow) => void (state = next),
    run: (command: string, input: object | null = null) => send("run", { command, input }), type: (text: string) => send("query", { text }), key: (key: string) => send("key", { key }), act: (title: string) => send("act", { title }),
    pick: async (id: string) => { await send("barItem", { which: "", id }); await app.wait(160); }, glance: () => send("bar", { which: "", icon: { x: 900, y: 0, width: 30, height: 24 }, screen: { x: 0, y: 0, width: 1440, height: 900 } }),
    went: () => atlas.calls("spaces.go").map((one) => one.to), shown: () => atlas.calls("menuBar.set").at(-1), menu: () => atlas.calls("menuBar.menu").at(-1)?.items as any[],
  };
}

test("列出各个桌面，打编号或名字找到，回车收起面板再切过去", async () => {
  const { app, atlas, run, type, key, went } = await start({ first: { k7: "写代码" } });
  await run("list");
  expect([app.shows("桌面 1"), app.shows("当前桌面"), app.shows("地图"), app.shows("全屏"), app.shows("写代码"), app.shows("桌面 2")]).toEqual([true, true, true, true, true, true]);
  await type("2"); // 起了名字，编号照样找得到
  expect([app.shows("写代码"), app.shows("地图")]).toEqual([true, false]);
  await key("enter");
  expect([went(), atlas.calls("ui.close").length]).toEqual([[7], 1]);
  await type("没有这个");
  expect(app.shows("没有找到")).toBe(true);
});
test("左右切、回到上一个，没放图标也行；还没切过就说明", async () => {
  const { atlas, run, went } = await start({ bar: false });
  await run("back");
  expect(atlas.toasts()).toEqual(["还没有切换过桌面"]);
  for (const command of ["right", "left", "back"]) await run(command);
  expect(went()).toEqual(["back", "right", "left", "back"]);
  expect([atlas.calls("menuBar.set"), atlas.calls("menuBar.menu")]).toEqual([[], []]);
});
test("给现在这个起名，给列表里选中的起名，再拿掉", async () => {
  const { app, atlas, kept, run, type, key, act, shown } = await start();
  await run("name");
  await type(" 开会 ");
  await key("enter");
  expect([kept.names, atlas.toasts().at(-1), shown().parts[1].text]).toEqual([{ k1: "开会" }, "已命名为“开会”", "开会"]);
  await run("list");
  await type("桌面 2");
  await act("命名…");
  expect(atlas.calls("ui.open").at(-1)).toEqual({ command: "name", input: { id: "k7" } });
  await run("name", { id: "k7" });
  await type("写代码");
  await key("enter");
  expect(kept.names).toEqual({ k1: "开会", k7: "写代码" });
  await run("name");
  await act("移除名称");
  expect([kept.names, atlas.toasts().at(-1), shown().parts[1].text]).toEqual([{ k7: "写代码" }, "已恢复默认名称", "1"]);
  await run("name", { id: "gone" });
  expect(app.shows("找不到这个桌面")).toBe(true);
});
test("图标旁写名字或编号，跟着用户自己切的变；太长的截短", async () => {
  const { say, shown } = await start({ first: { k7: "写季度总结和明年的全部计划" } });
  expect(shown()).toEqual({ parts: [{ icon: "assets/bar.svg" }, { text: "1", wide: "写季度总结和明年的全部…" }], tip: "当前桌面：桌面 1" });
  await say({ now: 7, before: 1 });
  expect([shown().parts[1].text, shown().tip]).toEqual(["写季度总结和明年的全部…", "当前桌面：写季度总结和明年的全部计划（桌面 2）"]);
  await say({ now: 5, before: 7 });
  expect(shown().parts[1].text).toBe("地图");
});
test("右键列出桌面，正在用的打勾，点了就切；别的命令也在", async () => {
  const { menu, pick, went } = await start({ first: { k7: "写代码" } });
  const rows = () => menu().filter((one) => one.id).map((one) => [one.id, one.title, one.symbol, one.on]);
  expect(rows()).toEqual([["go 1", "桌面 1", "1.square", true], ["go 5", "地图", "macwindow", false], ["go 7", "写代码", "2.square", false]]);
  expect(menu().flatMap((one) => one.command ?? [])).toEqual(["left", "right", "back", "name", "list"]);
  expect(menu().every((one) => one === "-" || one.symbol)).toBe(true);
  await pick("go 7");
  expect([went(), rows().map((one) => one[3])]).toEqual([[7], [false, false, true]]);
});
test("鼠标换了一块屏：点到原来那块的，说明并换成新的", async () => {
  const { atlas, elsewhere, pick, menu } = await start();
  elsewhere({ now: 8, before: null, spaces: [desk(8, 3), desk(9, 4)] });
  await pick("go 7");
  expect(atlas.toasts()).toEqual(["此桌面已关闭，或位于其他显示器。列表已更新，请重新选择"]);
  expect(menu().filter((one) => one.id).map((one) => one.title)).toEqual(["桌面 3", "桌面 4"]);
});
test("左键的小窗列出桌面，打开时重看一遍，点了就切", async () => {
  const { app, atlas, elsewhere, glance, went } = await start();
  elsewhere({ now: 8, before: 9, spaces: [desk(8, 3), desk(9, 4)] });
  await glance();
  await app.waitFor("role:button[桌面 4]");
  expect([app.shows("当前桌面"), app.shows("返回上一个桌面"), atlas.calls("spaces.list").length]).toEqual([true, true, 1]);
  await app.press("role:button[桌面 4]");
  await app.waitUntil(() => went().length === 1);
  expect(went()).toEqual([9]);
});
test("没给权限、系统换了写法、系统没给辅助功能，都说明白，不显示假的桌面", async () => {
  const none = await start({ permissions: [] });
  await none.run("list");
  expect(none.app.shows("你没有允许此工具切换桌面，可以在 Atlas 的“工具”页更改")).toBe(true);
  expect([none.shown(), none.menu().filter((one) => one.id)]).toEqual([{ tip: "你没有允许此工具切换桌面，可以在 Atlas 的“工具”页更改" }, []]);

  const changed = await start({ "spaces.go": () => { throw new Error("unsupported:"); } });
  await changed.end("unsupported:");
  expect(changed.shown()).toEqual({ tip: "此工具暂不支持当前的 macOS 版本，请等待工具更新" });
  await changed.run("right");
  expect(changed.atlas.toasts()).toEqual(["此工具暂不支持当前的 macOS 版本，请等待工具更新"]);
  // 下次用到时再听一次
  await changed.run("list");
  expect([changed.atlas.calls("spaces.onChanged").length, changed.app.shows("桌面 1")]).toEqual([2, true]);

  const blocked = await start({ "spaces.go": () => { throw new Error("system:accessibility"); } });
  await blocked.run("right");
  expect(blocked.atlas.toasts()[0]).toContain("辅助功能");
});
