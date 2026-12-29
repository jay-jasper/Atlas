import { expect, open, test } from "nsh/test";

const area = [0, 25, 1440, 875];
async function studio(more: Record<string, unknown> = {}) {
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
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 1120, height: 740, storage: { started: "yes" }, host: { handlers } } as never);
  await app.host.send("run", { command: "studio", input: null });
  await app.waitFor("id:board");
  const of = (name: string) => said.filter(([one]) => one === name).map(([, data]) => data);
  /** 从屏幕的一处拖到另一处，都用比例写。 */
  const pull = async (from: [number, number], to: [number, number]) => {
    const { width, height } = app.layout("id:board")!;
    const at = ([x, y]: [number, number]) => ({ x: x * width, y: y * height });
    await app.touch([{ id: 1, actions: [{ type: "down", target: "id:board", position: at(from) }, { type: "move", position: at(to) }, { type: "up" }] }]);
  };
  const kept = () => JSON.parse(app.storage().saved ?? "[]") as { title: string; frame: number[] }[];
  return { app, of, pull, kept };
}
const round = (frame: number[]) => frame.map((n) => Math.round(n * 1000) / 1000);

test("刚打开什么都没选；拖一块，起名，存成命令；再拖边改大小，存回同一条", async () => {
  const { app, of, pull, kept } = await studio();
  expect(app.shows("id:area")).toBe(false);
  await pull([0.02, 0.05], [0.4, 0.95]);
  await app.press("label:存成命令");
  expect(of("save")).toEqual([]);
  expect(of("toast").at(-1).text).toBe("先起个名字");
  await app.type("label:名字", "左窄");
  await app.press("label:存成命令");
  expect(round(of("save")[0].preview.frame)).toEqual([0, 0, 0.417, 1]);
  await pull([0.415, 0.5], [0.5, 0.5]);
  await app.press("label:保存修改");
  expect(of("save")[1].id).toBe(of("save")[0].id);
  expect(kept().map((one) => [one.title, ...round(one.frame)])).toEqual([["左窄", 0, 0, 0.5, 1]]);
  await app.press("label:删除");
  await app.press("label:删掉");
  expect([of("delete").length, kept(), app.shows("id:area")]).toEqual([1, [], false]);
});
test("自带的拖一下就是新位置，点空白处放下", async () => {
  const { app, of, pull } = await studio();
  await app.press("role:option[左半屏]");
  expect(app.shows("⌃⌥←")).toBe(true);
  expect(app.shows("label:删除")).toBe(false);
  await pull([0.25, 0.5], [0.5, 0.5]);
  expect(app.shows("label:存成命令")).toBe(true);
  await pull([0.95, 0.5], [0.95, 0.5]);
  expect([app.shows("id:area"), of("save").length]).toEqual([false, 0]);
});
test("放过去的是工作台后面的窗口，不是 Atlas 自己，也不是不管的应用", async () => {
  const { app, of } = await studio();
  await app.press("role:option[右半屏]");
  await app.press("label:把“备忘录”放过来");
  expect(of("move")).toEqual([{ id: 3, frame: [0.5, 0, 0.5, 1], gap: 0, margin: 0, screen: 0 }]);
});
test("Atlas 没答应存：说清楚怎么办，画好的还在", async () => {
  const { app, of, pull, kept } = await studio({ "commands.save": false });
  await pull([0.02, 0.05], [0.4, 0.95]);
  await app.type("label:名字", "左窄");
  await app.press("label:存成命令");
  expect(of("toast").at(-1).text).toContain("没存成");
  expect([kept(), app.shows("id:area")]).toEqual([[], true]);
});
test("没有权限也能画，只是没有放过去的按钮", async () => {
  const { app, pull } = await studio({ "windows.status": { allowed: "none", systemSnap: false } });
  await pull([0.02, 0.05], [0.4, 0.95]);
  expect([app.shows("id:area"), app.shows("label:把“备忘录”放过来")]).toEqual([true, false]);
});

test("手感：开关和间距都存；只列常用的键；能回去画位置", async () => {
  const { app } = await studio();
  const saved = () => app.host.calls().filter((one) => one.name === "settings.set").map((one) => one.data);
  await app.host.send("configure", null as never);
  await app.waitFor("label:窗口之间");
  await app.press("role:switch[一起调大小]");
  await app.press("role:radio[⌥⌘]");
  expect(saved()).toEqual([{ id: "link", value: true }, { id: "drag", value: "cmd+alt" }]);
  expect(app.shows("左半屏")).toBe(true);
  expect(app.shows("左上")).toBe(false);
  await app.press("role:radio[位置]");
  expect(app.shows("id:board")).toBe(true);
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
  await app.press("role:group[这一套里的窗口] >> role:button[邮件]");
  await app.press("role:radio[任意窗口]");
  await app.type("label:名字", "写作");
  await app.press("label:存成布局");
  expect(saved().map((one) => [one.title, ...one.windows.map((w) => w.app)])).toEqual([["写作", "a.notes", ""]]);
  expect(of("save").at(-1)).toEqual({ id: saved()[0]!.id, title: "写作", icon: "assets/layouts.svg", keywords: ["布局", "工作区", "layout", "workspace", "备忘录"] });
  open = [[7, "a.notes", "备忘录"], [9, "c.web", "浏览器"]];
  await app.press("label:放回去");
  await app.waitFor("1 个放好了，这 1 个没有");
  expect(moved.map((m) => [m.id, m.screen, ...m.frame])).toEqual([[7, 0, 0, 0, 0.5, 1], [9, 0, 0, 0, 0.5, 1]]);
  expect(app.shows("它不让移动")).toBe(true);
  await app.press("label:删除");
  await app.press("label:删掉");
  expect(saved()).toEqual([]);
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
  expect(app.shows("桌面上没有别的窗口")).toBe(true);
  expect(rows.layouts).toBe(undefined);
  opened = true;
  await app.host.send("run", { command: "layout-save", input: null });
  await app.waitUntil(() => rows.layouts !== undefined);
  const [layout] = JSON.parse(rows.layouts!);
  expect(layout.title).toBe("邮件");
  opened = false;
  await app.host.send("run", { command: layout.id, input: null });
  await app.waitUntil(() => of("toast").some((t: any) => t.text === "1 个窗口都放好了"));
  [opened, installed] = [false, false];
  await app.host.send("run", { command: layout.id, input: null });
  await app.waitUntil(() => of("toast").some((t: any) => t.text.startsWith("0 个放好了。邮件：没有开着")));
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
  await app.waitFor("动了，就是这样");
  expect(moved[0]).toEqual({ id: 3, frame: [0, 0, 0.5, 1], gap: 0, margin: 0, screen: 0 });
  await app.press("label:放回去");
  await app.waitFor("先动一个窗口试试");
  expect(moved[1]).toEqual({ id: 3, bounds: [0, 25, 800, 600] });
  expect([app.shows("⌃⌥←"), app.shows("label:打开系统设置")]).toEqual([true, true]);
  await app.press("label:跳过");
  expect(app.shows("id:board")).toBe(true);
  expect(app.storage().started).toBe("yes");
});
