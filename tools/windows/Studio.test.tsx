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
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 1120, height: 740, storage: { asked: "yes" }, host: { handlers } } as never);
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
