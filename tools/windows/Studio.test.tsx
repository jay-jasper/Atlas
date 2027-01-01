import { expect, open, test } from "nsh/test";

const area = [0, 25, 1440, 875];
async function studio(more: Record<string, unknown> = {}, platform = "macos") {
  const said: [string, any][] = [];
  const note = (name: string, answer: unknown) => async (data: unknown) => (said.push([name, data]), answer);
  const handlers = {
    "tool.ready": null, "ui.set": null, "ui.window": null, "ui.key": null, "settings.all": { gap: 0, margin: 0, ignore: ["skip.me"] }, "windows.snap": null, "settings.set": null, "settings.apps": [], "commands.hotkeyList": [["left", "左半屏"], ["top-left", "左上"]].map(([id, title]) => ({ id, title, keys: "", problem: null })),
    "windows.status": { allowed: "all", systemSnap: false },
    "windows.front": { id: 1, app: "dev.atlas.app", name: "Atlas", bounds: [100, 100, 900, 600], screen: 0, screens: [{ frame: [0, 0, 1440, 900], area }] },
    "windows.list": [["dev.atlas.app", "Atlas"], ["skip.me", "不管的"], ["a.notes", "备忘录"], ["b.mail", "邮件"]].map(([app, name], i) => ({ id: i + 1, app, name, title: "", bounds: [0, 25, 800, 600], screen: 0 })),
    "ui.toast": note("toast", null), "windows.move": note("move", { before: [0, 25, 800, 600], bounds: area, target: area }),
    "commands.save": note("save", true), "commands.delete": note("delete", true), ...more,
  };
  const app = await open("./App.tsx", { platform, locale: "zh-CN", width: 1120, height: 740, storage: { started: "yes" }, host: { handlers } } as never);
  await app.host.send("run", { command: "studio", input: null });
  await app.waitFor("role:radio[布局]");
  const of = (name: string) => said.filter(([one]) => one === name).map(([, data]) => data);
  /** 从屏幕的一处拖到另一处，都用比例写。 */
  const pull = async (from: [number, number], to: [number, number]) => {
    const { width, height } = app.layout("id:board")!;
    const at = ([x, y]: [number, number]) => ({ x: x * width, y: y * height });
    await app.touch([{ id: 1, actions: [{ type: "down", target: "id:board", position: at(from) }, { type: "move", position: at(to) }, { type: "up" }] }]);
  };
  const kept = () => JSON.parse(app.storage().saved ?? "[]") as { id: string; title: string; frame: number[] }[];
  return { app, of, pull, kept };
}
const round = (frame: number[]) => frame.map((n) => Math.round(n * 1000) / 1000);

test("第一页：写的是用户现在的键；点一格，动的是大窗口后面的窗口，不是 Atlas 自己，也不是不管的应用", async () => {
  const { app, of } = await studio({ "commands.hotkeyList": [{ id: "left", title: "左半屏", keys: "ctrl+alt+h", problem: null }, { id: "right", title: "右半屏", keys: "ctrl+alt+right", problem: "和“别的”撞了" }] });
  await app.waitFor("正在移动“备忘录”");
  expect(app.shows("⌃⌥H")).toBe(true);
  expect(app.shows("⌃⌥←")).toBe(false);
  expect(app.shows("“右半屏”的快捷键不可用：和“别的”撞了")).toBe(true);
  expect(app.shows("id:shadow")).toBe(false);
  await app.press("role:button[右半屏]");
  expect(of("move")).toEqual([{ id: 3, frame: [0.5, 0, 0.5, 1], gap: 0, margin: 0, screen: 0 }]);
});
test("第一页：方向键走格子，回车放过去；一开始没有选中的", async () => {
  const { app, of } = await studio();
  await app.waitFor("正在移动“备忘录”");
  await app.keyboard.press("enter");
  expect(of("move")).toEqual([]);
  await app.keyboard.press("down");
  await app.keyboard.press("right");
  await app.keyboard.press("enter");
  expect(of("move").map((m) => m.frame)).toEqual([[0, 0, 1, 0.5]]);
});
test("第一页：点键就录，换的是同一份快捷键", async () => {
  const { app, of } = await studio({ "commands.setHotkey": async (data: unknown) => (keyed.push(data), true) }, "linux"); // 离屏的 Mac 不把按键交给录键框
  const keyed: unknown[] = [];
  await app.waitFor("正在移动“备忘录”");
  await app.press("label:左半屏的快捷键");
  await app.keyboard.press("ctrl+alt+h");
  await app.waitUntil(() => keyed.length > 0);
  expect(keyed).toEqual([{ id: "left", keys: "ctrl+alt+h" }]);
  expect(of("move")).toEqual([]);
});
test("没有权限：整页说清楚，点“去允许”就去问；允许了自己回来", async () => {
  let allowed = "none";
  let asked = 0;
  const { app } = await studio({
    "windows.status": () => ({ allowed, systemSnap: false }),
    "windows.front": () => {
      asked++;
      if (allowed === "none") throw new Error("system:accessibility");
      return { id: 1, app: "dev.atlas.app", name: "Atlas", bounds: [100, 100, 900, 600], screen: 0, screens: [{ frame: [0, 0, 1440, 900], area }] };
    },
  });
  await app.waitFor("先允许 Atlas 移动窗口");
  expect(app.shows("role:button[左半屏]")).toBe(false);
  await app.press("label:前往允许");
  expect(asked).toBe(1);
  await app.press("role:radio[拖动]");
  expect(app.shows("label:前往允许")).toBe(true);
  await app.press("role:radio[位置]");
  allowed = "all";
  await app.waitFor("正在移动“备忘录”");
});

test("画一个新位置：拖一块，起名，存下来就回到第一页；再改大小，存回同一条；能删", async () => {
  const { app, of, pull, kept } = await studio();
  await app.press("label:绘制新位置");
  expect(app.shows("id:area")).toBe(false);
  await pull([0.02, 0.05], [0.4, 0.95]);
  await app.press("label:保存");
  expect(of("save")).toEqual([]);
  expect(of("toast").at(-1).text).toBe("请先输入名称");
  await app.type("label:名称", "左窄");
  await app.press("label:保存");
  expect(round(of("save")[0].preview.frame)).toEqual([0, 0, 0.417, 1]);
  await app.press("label:编辑“左窄”");
  await pull([0.415, 0.5], [0.5, 0.5]);
  await app.press("label:保存修改");
  expect(of("save")[1].id).toBe(of("save")[0].id);
  expect(kept().map((one) => [one.title, ...round(one.frame)])).toEqual([["左窄", 0, 0, 0.5, 1]]);
  await app.press("label:编辑“左窄”");
  await app.press("label:删除");
  await app.press("label:删除");
  expect([of("delete").length, kept(), app.shows("label:编辑“左窄”")]).toEqual([1, [], false]);
  // 删错了能拿回来，编号不变，快捷键和屏幕边上选的才接得上
  await app.press("label:撤销");
  expect(kept().map((one) => [one.id, one.title])).toEqual([[of("save")[0].id, "左窄"]]);
  expect([app.shows("label:编辑“左窄”"), app.shows("label:撤销")]).toEqual([true, false]);
});
test("Atlas 没答应存：说清楚怎么办，画好的还在", async () => {
  const { app, of, pull, kept } = await studio({ "commands.save": false });
  await app.press("label:绘制新位置");
  await pull([0.02, 0.05], [0.4, 0.95]);
  await app.type("label:名称", "左窄");
  await app.press("label:保存");
  expect(of("toast").at(-1).text).toContain("未能保存");
  expect([kept(), app.shows("id:area")]).toEqual([[], true]);
});

test("拖动：点一条边改它放什么，能分段；恢复以后能反悔；马上告诉 Atlas", async () => {
  const snaps: any[] = [];
  const db = table();
  const { app } = await studio({ "db.run": db.run, "windows.snap": (data: any) => void snaps.push(data), "settings.all": { gap: 0, margin: 0, ignore: [], edge: true, center: true } });
  const at = (edge: string) => snaps.at(-1).zones.filter((z: any) => z.at === edge).map((z: any) => [z.part ?? null, ...round(z.frame)]);
  await app.press("role:radio[拖动]");
  expect([snaps.at(-1).center, at("top")]).toEqual([true, [[null, 0, 0, 1, 1]]]);
  expect(app.shows("role:radiogroup[放置位置]")).toBe(false);
  await app.press("id:edge-top-0");
  await app.press("role:radiogroup[此边的分段数] >> role:radio[2]");
  await app.press("id:edge-top-1");
  await app.press("role:radiogroup[放置位置] >> role:radio[合适大小]");
  await app.waitUntil(() => at("top").length === 2 && at("top")[1][1] === 0.2);
  expect(at("top")).toEqual([[[0, 0.5], 0, 0, 0.5, 1], [[0.5, 1], 0.2, 0.2, 0.6, 0.6]]);
  await app.press("role:radiogroup[放置位置] >> role:radio[无]");
  await app.waitUntil(() => at("top").length === 1);
  await app.press("label:全部恢复默认");
  await app.waitUntil(() => at("top")[0]?.[0] === null);
  await app.press("label:恢复我的设置");
  await app.waitUntil(() => at("top")[0]?.[0] !== null);
  expect(JSON.parse(db.rows.edges!).top).toEqual(["left", ""]);
});

test("键位图：再按一个键就放好先前那个窗口，数字是自己的；再叫一次就收起", async () => {
  const front = { id: 3, app: "a.notes", name: "备忘录", bounds: [0, 25, 800, 600], screen: 0, screens: [{ frame: [0, 0, 1440, 900], area }] };
  const { app, of } = await studio({ "windows.front": front, "commands.hotkeyList": [{ id: "left", title: "左半屏", keys: "ctrl+alt+h", problem: null }] });
  await app.host.send("run", { command: "keys", input: null });
  await app.waitUntil(() => app.windowIds().includes("keymap"));
  await app.keyboard.press("h");
  await app.waitUntil(() => of("move").length === 1);
  expect(of("move")[0]).toEqual({ id: 3, frame: [0, 0, 0.5, 1], gap: 0, margin: 0 });
  await app.waitUntil(() => !app.windowIds().includes("keymap"));
  await app.host.send("run", { command: "keys", input: null });
  await app.waitUntil(() => app.windowIds().includes("keymap"));
  await app.host.send("run", { command: "keys", input: null });
  await app.waitUntil(() => !app.windowIds().includes("keymap"));
});
test("按住 ⌃⌥：键位图出来，松开就收；松得比它出来还快就不出", async () => {
  const { app } = await studio({ "commands.hotkeyList": [{ id: "left", title: "左半屏", keys: "ctrl+alt+left", problem: null }] });
  const there = () => app.windowIds().includes("keymap");
  await app.host.send("windows.hold", { on: true } as never);
  await app.waitUntil(there);
  await app.host.send("windows.hold", { on: false } as never);
  await app.waitUntil(() => !there());
  await app.host.send("windows.hold", { on: true } as never);
  await app.host.send("windows.hold", { on: false } as never);
  await app.wait(200);
  expect(there()).toBe(false);
});

test("手感：开关和间距都存；这里只列不是位置的键", async () => {
  const { app } = await studio({ "commands.hotkeyList": [["left", "左半屏"], ["grid", "选择区域放置窗口"]].map(([id, title]) => ({ id, title, keys: "", problem: null })) });
  const saved = () => app.host.calls().filter((one) => one.name === "settings.set").map((one) => one.data);
  await app.host.send("configure", null as never);
  await app.waitFor("label:窗口之间");
  await app.press("role:switch[同时调整大小]");
  await app.press("role:switch[按住 ⌃⌥ 查看键位图]");
  await app.press("role:radio[⌥⌘]");
  expect(saved()).toEqual([{ id: "link", value: true }, { id: "hold", value: true }, { id: "drag", value: "cmd+alt" }]);
  expect([app.shows("选择区域放置窗口"), app.shows("左半屏")]).toEqual([true, false]);
  await app.press("role:radio[位置]");
  await app.waitFor("role:button[左半屏]");
});

const screens = [{ id: "A", frame: [0, 0, 1440, 900], area }];
/** 假装的数据库，只认 `saved` 那张表。 */
const table = () => {
  const rows: Record<string, string> = {};
  return {
    rows,
    run: async (steps: { sql: string; params?: string[] }[]) => steps.map(({ sql, params }) => {
      if (sql.startsWith("INSERT")) rows[params![0]!] = params![1]!;
      return sql.startsWith("SELECT") && rows[params![0]!] ? [{ value: rows[params![0]!] }] : [];
    }),
  };
};
async function layouts(more: Record<string, unknown> = {}) {
  const db = table();
  const made = await studio({ "windows.screens": screens, "windows.icons": {}, "windows.open": true, "db.run": db.run, ...more });
  await made.app.press("role:radio[布局]");
  const saved = () => JSON.parse(db.rows.layouts ?? "[]") as { id: string; title: string; windows: { app: string; name: string }[] }[];
  return { ...made, saved, rows: db.rows };
}

test("布局：存下现在的窗口，换一格成任意窗口，放回去时没放好的写原因", async () => {
  let open = [[3, "a.notes", "备忘录"], [4, "b.mail", "邮件"]] as [number, string, string][];
  const moved: any[] = [];
  const { app, of, saved } = await layouts({
    "windows.list": () => open.map(([id, name, title]) => ({ id, app: name, name: title, title: "", bounds: [0, 25, 720, 875], screen: 0 })),
    "windows.move": (data: any) => {
      moved.push(data);
      return data.id === 9 ? { before: area, bounds: [500, 500, 100, 100], target: area } : { before: area, bounds: area, target: area };
    },
  });
  await app.waitFor("role:button[邮件]");
  await app.press("role:group[此布局中的窗口] >> role:button[邮件]");
  await app.press("role:radio[任意窗口]");
  await app.type("label:名称", "写作");
  await app.press("label:存为布局");
  expect(saved().map((one) => [one.title, ...one.windows.map((w) => w.app)])).toEqual([["写作", "a.notes", ""]]);
  expect(of("save").at(-1)).toEqual({ id: saved()[0]!.id, title: "写作", icon: "assets/layouts.svg", keywords: ["布局", "工作区", "layout", "workspace", "备忘录"] });
  open = [[7, "a.notes", "备忘录"], [9, "c.web", "浏览器"]];
  await app.press("label:恢复");
  await app.waitFor("已放置 1 个，以下 1 个未能放置");
  expect(moved.map((m) => [m.id, m.screen, ...m.frame])).toEqual([[7, 0, 0, 0, 0.5, 1], [9, 0, 0, 0, 0.5, 1]]);
  expect(app.shows("无法移动")).toBe(true);
  await app.press("label:删除");
  await app.press("label:删除");
  expect(saved()).toEqual([]);
  await app.press("label:撤销");
  expect(saved().map((one) => one.title)).toEqual(["写作"]);
});
test("布局的命令：没开的应用在后台打开，等到窗口再放；没装的说清楚", async () => {
  let opened = false;
  let installed = true;
  const { app, of, rows } = await layouts({
    "windows.list": () => (opened ? [{ id: 5, app: "b.mail", name: "邮件", title: "", bounds: [0, 25, 720, 875], screen: 0 }] : []),
    "windows.open": () => installed && (opened = true),
    "windows.move": () => ({ before: area, bounds: area, target: area }),
  });
  // 工具已经读过一次空的数据库，所以从界面存，再运行那条命令
  expect(app.shows("桌面上没有其他窗口")).toBe(true);
  expect(rows.layouts).toBe(undefined);
  opened = true;
  await app.host.send("run", { command: "layout-save", input: null });
  await app.waitUntil(() => rows.layouts !== undefined);
  const [layout] = JSON.parse(rows.layouts!);
  expect(layout.title).toBe("邮件");
  opened = false;
  await app.host.send("run", { command: layout.id, input: null });
  await app.waitUntil(() => of("toast").some((t: any) => t.text === "1 个窗口已全部放置"));
  [opened, installed] = [false, false];
  await app.host.send("run", { command: layout.id, input: null });
  await app.waitUntil(() => of("toast").some((t: any) => t.text.startsWith("已放置 0 个。邮件：未运行")));
});
test("插拔显示器：开关默认关，不看也不记；打开以后换了组合又换回来，窗口放回去", async () => {
  let now: any = [...screens];
  let at = [0, 25, 720, 875];
  const moved: any[] = [];
  const handlers = {
    "windows.screens": () => now, "windows.list": () => [{ id: 3, app: "a.notes", name: "备忘录", title: "", bounds: at, screen: 0 }],
    "windows.move": (data: any) => (moved.push(data), { before: area, bounds: area, target: area }),
  };
  const off = await layouts(handlers);
  await off.app.host.send("windows.screens", {} as never);
  expect(off.rows.displays).toBe(undefined);

  const { app, rows } = await layouts({ ...handlers, "settings.all": { gap: 0, margin: 0, ignore: [], displays: true } });
  await app.waitUntil(() => rows.displays !== undefined);
  now = [...screens, { id: "B", frame: [1440, 0, 1000, 1000], area: [1440, 0, 1000, 1000] }];
  at = [300, 300, 400, 400];
  await app.host.send("windows.screens", {} as never);
  expect(moved).toEqual([]);
  now = [...screens];
  await app.host.send("windows.screens", {} as never);
  await app.waitUntil(() => moved.length > 0);
  expect(moved[0]).toEqual({ id: 3, frame: [0, 0, 0.5, 1], screen: 0 });
});
test("第一次打开：先动一下后面的窗口，能放回去，跳过以后不再出现", async () => {
  const moved: any[] = [];
  let bounds = [0, 25, 800, 600];
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 1120, height: 740, host: { handlers: {
    "tool.ready": null, "ui.set": null, "ui.window": null, "ui.toast": null, "settings.all": { gap: 0, margin: 0, ignore: [] }, "windows.snap": null, "commands.hotkeyList": [{ id: "left", title: "左半屏", keys: "ctrl+alt+left", problem: null }],
    "windows.status": { allowed: "all", systemSnap: true }, "windows.openTiling": null,
    "windows.front": { id: 1, app: "dev.atlas.app", name: "Atlas", bounds: [100, 100, 900, 600], screen: 0, screens: [{ frame: [0, 0, 1440, 900], area }] },
    "windows.list": () => [{ id: 1, app: "dev.atlas.app", name: "Atlas", title: "", bounds: [100, 100, 900, 600], screen: 0 }, { id: 3, app: "a.notes", name: "备忘录", title: "", bounds, screen: 0 }],
    "windows.move": (data: any) => {
      moved.push(data);
      const before = bounds;
      bounds = data.bounds ?? [0, 25, 720, 875];
      return { before, bounds, target: bounds };
    },
  } } } as never);
  await app.host.send("run", { command: "studio", input: null });
  await app.press("label:放到左半屏");
  await app.waitFor("窗口已移动，操作就是这样简单");
  expect(moved[0]).toEqual({ id: 3, frame: [0, 0, 0.5, 1], gap: 0, margin: 0, screen: 0 });
  await app.press("label:恢复");
  await app.waitFor("先试着移动一个窗口");
  expect(moved[1]).toEqual({ id: 3, bounds: [0, 25, 800, 600] });
  expect([app.shows("⌃⌥←"), app.shows("label:打开系统设置")]).toEqual([true, true]);
  await app.press("label:跳过");
  await app.waitFor("role:button[左半屏]");
  expect(app.storage().started).toBe("yes");
});
test("布局图上直接拖：拖边两格一起变，拖到另一格上对调", async () => {
  const { app, saved } = await layouts({ "windows.list": () => [[3, "a.notes", "备忘录", 0], [4, "b.mail", "邮件", 720]].map(([id, name, title, x]) => ({ id, app: name, name: title, title: "", bounds: [x, 25, 720, 875], screen: 0 })) });
  await app.waitFor("role:button[邮件]");
  const mine = "role:group[屏幕和窗口] >> role:button[备忘录]";
  await app.type("label:名称", "写作");
  await app.press("label:存为布局");
  const box = app.layout(mine)!;
  const drag = async (from: { x: number; y: number }, to: { x: number; y: number }) => app.touch([{ id: 1, actions: [{ type: "down", target: mine, position: from }, { type: "move", position: to }, { type: "up" }] }] as never);
  await drag({ x: box.width - 3, y: 200 }, { x: box.width - 3 + box.width / 2, y: 200 });
  await app.press("label:保存修改");
  expect((saved()[0]!.windows as any[]).map((w) => [w.app, ...w.frame])).toEqual([["a.notes", 0, 0, 0.75, 1], ["b.mail", 0.75, 0, 0.25, 1]]);
  const wide = app.layout(mine)!.width;
  await drag({ x: 60, y: 200 }, { x: wide + 40, y: 200 });
  await app.press("label:保存修改");
  expect((saved()[0]!.windows as any[]).map((w) => [w.app, ...w.frame])).toEqual([["b.mail", 0, 0, 0.75, 1], ["a.notes", 0.75, 0, 0.25, 1]]);
});
