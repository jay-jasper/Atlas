import { expect, open, test } from "nsh/test";

const MENUS = { pid: 7, app: "备忘录", id: "com.notes", icon: "", items: [
  { path: "1.0", titles: ["文件", "新建"], find: ["文件\nwenjian\nwj", "新建\nxinjian\nxj"], keys: "⌘N", on: true, checked: false },
  { path: "2.0", titles: ["编辑", "截一块"], find: ["编辑\nbianji\nbj", "截一块\njieyikuai\njyk"], keys: "⇧⌘4", on: true, checked: false },
] };
const SYSTEM = [{ id: 30, titles: ["系统", "截一块"], find: ["系统\nxitong\nxt", "截一块\njieyikuai\njyk"], keys: "⇧⌘4", on: true }];

/** 假的 Atlas：记下让它做过什么。 */
async function shown(settings: object = {}, more: object = {}) {
  const did: Record<string, any[]> = {};
  const note = (name: string, answer: unknown = null) => (data: unknown) => { (did[name] ??= []).push(data); return answer; };
  const quiet = Object.fromEntries(["tool.ready", "tool.alive", "tool.problem", "ui.set", "ui.toast", "ui.key", "ui.close", "ui.guide", "widget.set", "menuBar.set", "menuBar.menu", "overlay.shortcuts", "job.stop"].map((name) => [name, note(name)]));
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 800, height: 440, host: { handlers: {
    ...quiet, "settings.all": settings, "db.run": (steps: unknown) => (steps as unknown[]).map(() => []), "job.tell": note("job.tell", true),
    "elements.menus": note("elements.menus", MENUS), "elements.shortcuts": note("elements.shortcuts", SYSTEM), "elements.press": note("elements.press", true), "elements.pressShortcut": note("elements.pressShortcut", true), ...more,
  } as never } } as never);
  await app.host.send("look", { chinese: true, bar: true } as never);
  await app.wait(80);
  const run = async (command: string) => { await app.host.send("run", { command, input: null } as never); await app.wait(60); };
  return { app, did, run, last: (name: string) => did[name]?.at(-1) };
}

test("改了按住几秒、怎么叫出来，马上换；0 秒就停", async () => {
  const { app, did, last } = await shown({ hold: 1, way: "hold" });
  expect(did["overlay.shortcuts"]!.map((one) => one.now)).toEqual([{ hold: 1, double: false, pins: {} }]);
  await app.host.send("settings", { hold: 2, way: "double" } as never);
  await app.wait(40);
  expect(last("job.tell")).toMatchObject({ keep: true, data: { hold: 2, double: true, pins: {} } });
  await app.host.send("settings", { hold: 0, way: "double" } as never);
  await app.wait(40);
  expect([did["job.stop"]!.length, did["overlay.shortcuts"]!.length]).toEqual([1, 1]);
});
test("一开始就设成 0：什么都不开，也不要权限", async () => {
  const { did } = await shown({ hold: 0 });
  expect(did["overlay.shortcuts"]).toBe(undefined);
});
test("系统没给“辅助功能”：带用户去开，开了就去掉那句", async () => {
  const { app, did, last } = await shown({ hold: 1 });
  const id = last("overlay.shortcuts").job;
  await app.host.send("job", { id, what: { say: { access: false } } } as never);
  await app.wait(40);
  expect([did["ui.guide"]!.length, typeof last("tool.problem").text]).toEqual([1, "string"]);
  await app.host.send("job", { id, what: { say: { access: true } } } as never);
  await app.wait(40);
  expect(last("tool.problem").text ?? null).toBe(null);
});
test("这个应用的和系统的一起列；读不出系统的，应用的照样列", async () => {
  const both = await shown({ hold: 0 });
  await both.run("list");
  expect([both.last("elements.menus").keys, both.app.shows("新建"), both.app.shows("系统    ⇧⌘4")]).toEqual([true, true, true]);
  const one = await shown({ hold: 0 }, { "elements.shortcuts": () => { throw new Error("failed:x"); } });
  await one.run("list");
  expect([one.app.shows("新建"), one.app.shows("系统    ⇧⌘4")]).toEqual([true, false]);
});
test("重复的：菜单里的和系统的撞了也算，点哪条就按哪条", async () => {
  const { app, run, last } = await shown({ hold: 0 });
  await run("clashes");
  expect([app.shows("新建"), app.shows("编辑    ⇧⌘4"), app.shows("系统    ⇧⌘4")]).toEqual([false, true, true]);
  await app.press("系统    ⇧⌘4");
  await app.waitUntil(() => last("elements.pressShortcut") !== undefined);
  expect([last("elements.pressShortcut").id, last("elements.press")]).toEqual([30, undefined]);
});
