import { expect, open, test } from "nsh/test";
import type { SettingsPageInfo } from "atlas-sdk";
import { whyStuck } from "./deeds";
import { find } from "./pages";

const switches = [{ id: "dark", name: "深色模式", on: false }, { id: "mic", name: "静音麦克风", on: true }, { id: "desktop", name: "隐藏桌面图标", on: false }];
const page = (id: string, name: string, en: string, items: [string, string, string][] = []): SettingsPageInfo => ({ id, name, en, icon: "", items: items.map(([anchor, title, words]) => ({ anchor, title, words })) });
const PAGES = [page("privacy", "隐私与安全性", "Privacy & Security", [["Privacy_ScreenCapture", "录屏与系统录音", "屏幕 录制"]]), page("login", "登录项与扩展", "Login Items"), page("lock", "锁定屏幕", "Lock Screen")];

const APPS = [{ pid: 1, id: "a", name: "甲" }, { pid: 2, id: "b", name: "乙" }, { pid: 3, id: "c", name: "丙" }];
const DISKS = [{ path: "/Volumes/备份", name: "备份", size: 5e11, free: 1e11, icon: "", with: [] }, { path: "/Volumes/照片", name: "照片", size: 5e11, free: 1e11, icon: "", with: [] }];
/** 全是假的：什么也不会真的锁、睡或者清空。 */
async function start(command: string, answer: number | null = null, settings: Record<string, unknown> = {}) {
  const ran: string[] = [];
  const said: string[] = [];
  let listening = "";
  /** 记成 `名字 参数`。 */
  const does = (name: string, words: (data: any) => unknown[] = () => [], reply: (data: any) => unknown = () => null) => ({ [name]: async (data: any) => (ran.push([name, ...words(data ?? {})].join(" ")), reply(data)) });
  const handlers = {
    "tool.ready": null, "ui.set": null, "ui.window": null, "ui.key": null, "ui.progress": null, "job.stop": null, "settings.all": settings, "commands.hotkeyList": [],
    "ui.toast": async (data: any) => void said.push(data.text),
    "ui.ask": async (data: any) => (said.push(data.text), answer),
    ...Object.assign({}, ...["system.lock", "system.logOut", "system.restart", "system.shutDown", "system.emptyTrash"].map((name) => does(name))),
    ...does("system.trashCount", () => [], () => 3),
    ...does("system.switches", () => [], () => switches),
    ...does("system.setSwitch", ({ id, on }) => (on === undefined ? [id] : [id, on]), ({ id, on }) => ({ name: switches.find((s) => s.id === id)!.name, on: on ?? true })),
    "system.pages": PAGES,
    ...does("system.openPage", ({ id, anchor }) => [id, anchor], () => true),
    ...does("apps.running", ({ mayQuit }) => [mayQuit], () => APPS),
    ...does("apps.quit", ({ apps }) => apps.map((one: any) => `${one.pid}/${one.id}`), () => []),
    "system.volumes": DISKS,
    "system.onVolumes": async (data: any) => void (listening = data.job),
    ...does("system.eject", ({ paths }) => paths ?? [], ({ paths }) => (paths?.[0] === "/Volumes/备份" ? { done: [], failed: [{ name: "备份", why: "资源忙", by: [{ name: "预览", app: { pid: 7, id: "b" } }] }] } : { done: ["照片"], failed: [] })),
  };
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 1000, height: 660, host: { handlers } } as never);
  await app.wait(50);
  await app.host.send("run", { command, input: null });
  await app.wait(100);
  /** 接上、拔掉了磁盘。 */
  const volumes = async (say: object[]) => { await app.host.send("job", { id: listening, what: { say } } as never); await app.wait(50); };
  if (command === "disks") await volumes(DISKS);
  return { app, ran, said, volumes };
}

test("一步就到的还是一步：锁屏、深色直接做，不读别的", async () => {
  const lock = await start("lock");
  expect(lock.ran).toEqual(["system.lock"]);
  const dark = await start("dark");
  expect([dark.ran, dark.said]).toEqual([["system.setSwitch dark"], ["深色模式：已打开"]]);
});
test("找不回来的先问，不点头就不做", async () => {
  for (const [command, looked, does] of [["empty-trash", "system.trashCount", "system.emptyTrash"], ["quit-all", "apps.running true", "apps.quit 1/a 2/b 3/c"]] as const) {
    expect((await start(command, 1)).ran).toEqual([looked]);
    expect((await start(command, null)).ran).toEqual([looked]);
    expect((await start(command, 0)).ran).toEqual([looked, does]);
  }
  for (const [command, does] of [["log-out", "system.logOut"], ["restart", "system.restart"], ["shut-down", "system.shutDown"]] as const) {
    expect((await start(command, 1)).ran).toEqual([]);
    expect((await start(command, 0)).ran).toEqual([does]);
  }
});
test("窗口里按开关，换成和现在相反的，以程序说的为准", async () => {
  const { app, ran } = await start("toggles");
  await app.waitFor("role:switch[静音麦克风]");
  await app.press("role:switch[静音麦克风]");
  await app.press("role:switch[深色模式]");
  await app.wait(50);
  expect(ran.filter((one) => one.startsWith("system.setSwitch"))).toEqual(["system.setSwitch mic false", "system.setSwitch dark true"]);
  await app.press("role:switch[静音麦克风]");
  expect(ran.at(-1)).toBe("system.setSwitch mic true");
});
test("找系统设置：没打字只有大页，打了字小项也找，名字对上的在前", () => {
  expect(find(PAGES, "").map((row) => row.title)).toEqual(["隐私与安全性", "登录项与扩展", "锁定屏幕"]);
  expect(find(PAGES, "录屏").map((row) => [row.title, row.anchor])).toEqual([["录屏与系统录音", "Privacy_ScreenCapture"]]);
  expect(find(PAGES, "屏幕").map((row) => row.title)).toEqual(["锁定屏幕", "录屏与系统录音"]);
  expect(find(PAGES, "没有的")).toEqual([]);
});
test("全部退出时，定了要留的不退；全是要留的就不问", async () => {
  expect((await start("quit-all", 0, { keep: ["b"] })).ran).toEqual(["apps.running true", "apps.quit 1/a 3/c"]);
  const all = await start("quit-all", 0, { keep: ["a", "b", "c"] });
  expect([all.ran, all.said]).toEqual([["apps.running true"], ["已打开的应用都在保留列表中"]]);
});
test("挑着退：点一行只是勾上，说了退才退勾上的那几个", async () => {
  const { app, ran } = await start("quit");
  await app.press("role:option[甲]");
  await app.press("role:option[甲]");
  await app.press("role:option[丙]");
  await app.press("role:option[乙]");
  await app.press("role:checkbox[选择 乙]");
  expect(ran).toEqual(["apps.running true"]);
  await app.host.send("act", { title: "退出所选的 1 个" });
  await app.wait(50);
  expect(ran[1]).toBe("apps.quit 3/c");
});
test("只推一块；推不出来说是谁占着，能请它退出再推", async () => {
  const { app, ran, said } = await start("disks");
  await app.press("role:option[照片]");
  await app.wait(50);
  expect([ran[0], said.at(-1)]).toEqual(["system.eject /Volumes/照片", "已推出“照片”，可以拔出了"]);
  await app.press("role:option[备份]");
  await app.wait(50);
  expect(app.shows("text:无法推出“备份”，“预览”正在使用")).toBe(true);
  await app.host.send("act", { title: "退出“预览”后重试" });
  await app.wait(50);
  expect(ran.slice(-2)).toEqual(["apps.quit 7/b", "system.eject /Volumes/备份"]);
});
test("推磁盘时插上、拔掉的马上跟上；等太久的说清楚", async () => {
  const { app, volumes } = await start("disks");
  await volumes([...DISKS, { ...DISKS[0], path: "/Volumes/新的", name: "新的" }]);
  expect(app.shows("role:option[新的]")).toBe(true);
  await volumes([]);
  expect(app.shows("role:option[照片]")).toBe(false);
  expect(whyStuck({ name: "备份", why: "", late: true, by: [] })).toBe("等待一分钟后，“备份”仍未推出");
});
test("打开系统设置的一页", async () => {
  const { app, ran } = await start("pages");
  await app.press("role:option[登录项与扩展]");
  await app.wait(50);
  expect(ran).toEqual(["system.openPage login "]);
});
