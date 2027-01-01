import { expect, open, test } from "nsh/test";

const item = (path: string, titles: string[], find: string[], more: object = {}) => ({ path, titles, find, keys: "", on: true, checked: false, ...more });
const menus = { pid: 7, app: "假应用", id: "a.b", icon: "", items: [
  item("1.0", ["文件", "新建"], ["文件\nwenjian\nwj", "新建\nxinjian\nxj"], { keys: "⌘N" }),
  item("2.3", ["编辑", "重做"], ["编辑\nbianji\nbj", "重做\nchongzuo\ncz"]),
  item("2.4", ["编辑", "粘贴"], ["编辑\nbianji\nbj", "粘贴\nzhantie\nzt"], { on: false }),
] };
const stage = async (command: string, more: object = {}) => {
  const did: [string, any][] = [];
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", host: { handlers: {
    "tool.ready": null, "tool.alive": null, "tool.problem": null, "ui.set": null, "ui.toast": null, "ui.key": null, "db.run": (steps: any) => steps.map(() => []), "settings.all": {}, "job.stop": null,
    "elements.menus": menus, "ui.close": () => { did.push(["close", null]); return null; }, "elements.press": (data: any) => { did.push(["press", data]); return true; }, ...more,
  } as never } } as never);
  await app.wait(60);
  const send = async (name: string, data: unknown) => { await app.host.send(name, data as never); await app.wait(60); };
  await send("run", { command, input: null });
  return { app, did, send };
};

test("按首字母找到一条，回车先收起面板再点，名字一起给，好核对", async () => {
  const { app, did, send } = await stage("menus");
  expect(app.shows("text:重做")).toBe(true);
  await send("query", { text: "cz" });
  expect([app.shows("text:重做"), app.shows("text:新建")]).toEqual([true, false]);
  await send("key", { key: "enter" });
  expect(did.map(([name]) => name)).toEqual(["close", "press"]);
  expect(did[1]![1]).toMatchObject({ pid: 7, path: "2.3", title: "重做" });
});
test("没有权限、应用没反应，写在列表里", async () => {
  const refused = await stage("menus", { "elements.menus": async () => { throw new Error("system:accessibility"); } });
  expect(refused.app.shows("text:没有权限。请在“系统设置 › 隐私与安全性 › 辅助功能”中允许 Atlas，然后重新打开")).toBe(true);
  const quiet = await stage("menus", { "elements.menus": async () => { throw new Error("failed:quiet 假应用"); } });
  expect(quiet.app.shows("text:假应用没有响应，请稍后再试")).toBe(true);
});
test("图标先答的先出，没回答的最后说一声，点的是第几个", async () => {
  let finish: (silent: unknown) => void = () => {};
  let id = "";
  const { app, did, send } = await stage("icons", { "elements.trays": (data: any) => { id = data.job; return new Promise((done) => { finish = done; }); } });
  await send("job", { id, what: { say: [{ pid: 3, n: 1, titles: ["假图标"], find: ["假图标\njiatubiao\njtb"], icon: "" }] } });
  expect(app.shows("text:假图标")).toBe(true);
  finish([{ pid: 9, name: "卡住的" }]);
  await app.wait(60);
  await send("query", { text: "jtb" });
  await send("key", { key: "enter" });
  expect(did.find(([name]) => name === "press")![1]).toMatchObject({ pid: 3, n: 1 });
});
