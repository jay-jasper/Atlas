import { expect, open, test } from "nsh/test";
import { find, type Page } from "./pages";

const switches = [{ id: "dark", name: "深色模式", on: false }, { id: "mic", name: "静音麦克风", on: true }, { id: "desktop", name: "隐藏桌面图标", on: false }];
const page = (id: string, name: string, en: string, items: [string, string, string][] = []): Page => ({ id, name, en, icon: "", items: items.map(([anchor, title, words]) => ({ anchor, title, words })) });
const PAGES = [page("privacy", "隐私与安全性", "Privacy & Security", [["Privacy_ScreenCapture", "录屏与系统录音", "屏幕 录制"]]), page("login", "登录项与扩展", "Login Items"), page("lock", "锁定屏幕", "Lock Screen")];

/** 全是假的：什么也不会真的锁、睡或者清空。 */
async function start(command: string, answer: number | null = null) {
  const ran: string[] = [];
  const said: string[] = [];
  const reply = (name: string, [what, id, to]: string[]) =>
    name === "toggles" ? (what === "list" ? switches : { name: switches.find((s) => s.id === id)!.name, on: to ? to === "on" : true }) : name === "syspages" ? PAGES : what === "trash-count" ? 3 : what === "apps" ? ["甲", "乙"] : what === "quit-all" ? [] : true;
  const handlers = {
    "tool.ready": null, "ui.set": null, "ui.window": null, "ui.key": null, "settings.all": {}, "commands.hotkeyList": [],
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
  for (const [command, looked] of [["empty-trash", "trash-count"], ["quit-all", "apps"]] as const) {
    expect((await start(command, 1)).ran).toEqual([`syscmd ${looked}`]);
    expect((await start(command, null)).ran).toEqual([`syscmd ${looked}`]);
    expect((await start(command, 0)).ran).toEqual([`syscmd ${looked}`, `syscmd ${command}`]);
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
