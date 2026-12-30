import { expect, open, test } from "nsh/test";
import { find, type Page } from "./pages";

const switches = [{ id: "dark", name: "深色模式", on: false }, { id: "mic", name: "静音麦克风", on: true }, { id: "desktop", name: "隐藏桌面图标", on: false }];
const page = (id: string, name: string, en: string, items: [string, string, string][] = []): Page => ({ id, name, en, icon: "", items: items.map(([anchor, title, words]) => ({ anchor, title, words })) });
const PAGES = [page("privacy", "隐私与安全性", "Privacy & Security", [["Privacy_ScreenCapture", "录屏与系统录音", "屏幕 录制"]]), page("login", "登录项与扩展", "Login Items"), page("lock", "锁定屏幕", "Lock Screen")];

const APPS = [{ key: "1/a", id: "a", name: "甲", icon: "" }, { key: "2/b", id: "b", name: "乙", icon: "" }, { key: "3/c", id: "c", name: "丙", icon: "" }];
const DISKS = [{ path: "/Volumes/备份", name: "备份", size: 5e11, free: 1e11, icon: "", with: [] }, { path: "/Volumes/照片", name: "照片", size: 5e11, free: 1e11, icon: "", with: [] }];
/** 全是假的：什么也不会真的锁、睡或者清空。 */
async function start(command: string, answer: number | null = null, settings: Record<string, unknown> = {}) {
  const ran: string[] = [];
  const said: string[] = [];
  const reply = (name: string, [what, id, to]: string[]) =>
    name === "toggles" ? (what === "list" ? switches : { name: switches.find((s) => s.id === id)!.name, on: to ? to === "on" : true }) : name === "syspages" ? PAGES : what === "trash-count" ? 3 : what === "apps" ? APPS : what === "quit" ? [] : what === "disks" ? DISKS : what === "eject" ? (id === "/Volumes/备份" ? { done: [], failed: [{ name: "备份", why: "资源忙", by: [{ name: "预览", key: "7/b" }] }] } : { done: ["照片"], failed: [] }) : true;
  const handlers = {
    "tool.ready": null, "ui.set": null, "ui.window": null, "ui.key": null, "settings.all": settings, "commands.hotkeyList": [],
    "ui.toast": async (data: any) => void said.push(data.text),
    "ui.ask": async (data: any) => (said.push(data.text), answer),
    "program.run": async ({ name, args }: any) => (ran.push([name, ...args].join(" ")), { code: 0, out: JSON.stringify(reply(name, args)), err: "" }),
  };
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 1000, height: 660, host: { handlers } } as never);
  await app.wait(50);
  await app.host.send("run", { command, input: null });
  await app.wait(100);
  return { app, ran, said };
}

test("一步就到的还是一步：锁屏、深色直接做，不读别的", async () => {
  const lock = await start("lock");
  expect(lock.ran).toEqual(["syscmd lock"]);
  const dark = await start("dark");
  expect([dark.ran, dark.said]).toEqual([["toggles set dark"], ["深色模式：开"]]);
});
test("找不回来的先问，不点头就不做", async () => {
  for (const [command, looked, does] of [["empty-trash", "trash-count", "empty-trash"], ["quit-all", "apps", "quit 1/a 2/b 3/c"]] as const) {
    expect((await start(command, 1)).ran).toEqual([`syscmd ${looked}`]);
    expect((await start(command, null)).ran).toEqual([`syscmd ${looked}`]);
    expect((await start(command, 0)).ran).toEqual([`syscmd ${looked}`, `syscmd ${does}`]);
  }
  for (const command of ["log-out", "restart", "shut-down"]) {
    expect((await start(command, 1)).ran).toEqual([]);
    expect((await start(command, 0)).ran).toEqual([`syscmd ${command}`]);
  }
});
test("窗口里按开关，换成和现在相反的，以程序说的为准", async () => {
  const { app, ran } = await start("toggles");
  await app.waitFor("role:switch[静音麦克风]");
  await app.press("role:switch[静音麦克风]");
  await app.press("role:switch[深色模式]");
  await app.wait(50);
  expect(ran.filter((one) => one.includes(" set "))).toEqual(["toggles set mic off", "toggles set dark on"]);
  await app.press("role:switch[静音麦克风]");
  expect(ran.at(-1)).toBe("toggles set mic on");
});
test("找系统设置：没打字只有大页，打了字小项也找，名字对上的在前", () => {
  expect(find(PAGES, "").map((row) => row.title)).toEqual(["隐私与安全性", "登录项与扩展", "锁定屏幕"]);
  expect(find(PAGES, "录屏").map((row) => [row.title, row.anchor])).toEqual([["录屏与系统录音", "Privacy_ScreenCapture"]]);
  expect(find(PAGES, "屏幕").map((row) => row.title)).toEqual(["锁定屏幕", "录屏与系统录音"]);
  expect(find(PAGES, "没有的")).toEqual([]);
});
test("全部退出时，定了要留的不退；全是要留的就不问", async () => {
  expect((await start("quit-all", 0, { keep: ["b"] })).ran).toEqual(["syscmd apps", "syscmd quit 1/a 3/c"]);
  const all = await start("quit-all", 0, { keep: ["a", "b", "c"] });
  expect([all.ran, all.said]).toEqual([["syscmd apps"], ["开着的都是你要留的"]]);
});
test("挑着退：点一行只是勾上，说了退才退勾上的那几个", async () => {
  const { app, ran } = await start("quit");
  await app.press("role:option[甲]");
  await app.press("role:option[甲]");
  await app.press("role:option[丙]");
  await app.press("role:option[乙]");
  await app.press("role:checkbox[勾上 乙]");
  expect(ran).toEqual(["syscmd apps"]);
  await app.host.send("act", { title: "退出勾上的 1 个" });
  await app.wait(50);
  expect(ran[1]).toBe("syscmd quit 3/c");
});
test("只推一块；推不出来说是谁占着，能请它退出再推", async () => {
  const { app, ran, said } = await start("disks");
  await app.press("role:option[照片]");
  await app.wait(50);
  expect([ran[1], said.at(-1)]).toEqual(["syscmd eject /Volumes/照片", "已推出“照片”，可以拔了"]);
  await app.press("role:option[备份]");
  await app.wait(50);
  expect(app.shows("text:“备份”推不出来，“预览”正在用它")).toBe(true);
  await app.host.send("act", { title: "退出“预览”再推一次" });
  await app.wait(50);
  expect(ran.filter((one) => !one.endsWith("disks")).slice(-2)).toEqual(["syscmd quit 7/b", "syscmd eject /Volumes/备份"]);
});
