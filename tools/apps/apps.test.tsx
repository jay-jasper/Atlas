import { expect, open, test } from "nsh/test";
import { ago, type App, rows, type Update } from "./list";

const DAY = 86_400_000;
const app = (name: string, size: number, more: Partial<App> = {}): App => ({ path: `/Applications/${name}.app`, name, version: "1.0", size, running: false, icon: "", ...more });
const APPS = [app("画图", 500, { used: Date.now() - 2 * DAY }), app("音乐", 900, { running: true, used: Date.now() }), app("旧游戏", 3000)];
const up = (name: string, newer: boolean, more: Partial<Update> = {}): Update => ({ path: `/Applications/${name}.app`, name, version: "1.0", newer, found: "2.0", from: "App Store", ...more });
const LEFT = [{ path: "/Applications/画图.app", why: "应用", sure: true, size: 500, admin: false }, { path: "/Users/x/Library/Caches/huatu", why: "缓存", sure: true, size: 20, admin: false }, { path: "/Users/x/Library/Group Containers/shared", why: "和同一家的别的应用共用", sure: false, size: 80, admin: false }];

test("表：查到的并到同一行，按大小、上次用、名字排，没有数的在最后", () => {
  const found = Object.fromEntries([up("画图", true), up("音乐", false), up("旧游戏", false, { found: undefined }), { path: "brew:jq", name: "jq", version: "1.6", newer: true, found: "1.7" }].map((u) => [u.path, u]));
  const names = (more: object) => rows(APPS, found, { newer: false, text: "", by: "size", down: true, ...more }).map((row) => row.name);
  expect(names({})).toEqual(["旧游戏", "音乐", "画图", "jq"]);
  expect(names({ by: "used", down: false }).slice(0, 2)).toEqual(["画图", "音乐"]);
  expect(names({ by: "used", down: true }).slice(0, 2)).toEqual(["音乐", "画图"]);
  expect(names({ newer: true })).toEqual(["画图", "jq"]);
  expect(names({ text: "J" })).toEqual(["jq"]);
  const now = Date.now();
  expect([ago(undefined), ago(now - 1000, now), ago(now - 59 * DAY, now), ago(now - 90 * DAY, now)]).toEqual(["", "今天", "59 天前", "3 个月前"]);
});

/** 假的程序：什么应用也不会真的卸。 */
async function start(command: string, input: object | null = null, more: { settings?: object; removed?: object; hold?: Promise<unknown> } = {}) {
  const ran: { name: string; args: string[]; input?: string }[] = [];
  const [started, stopped, opened, toasts]: [string[], number[], any[], string[]] = [[], [], [], []];
  const answers: Record<string, unknown> = { apps: APPS, canundo: false, icon: "", plan: LEFT, undo: { back: 2, failed: [] }, remove: more.removed ?? { moved: LEFT.slice(0, 2).map((i) => i.path), failed: [], gone: true } };
  const handlers = {
    "tool.ready": null, "ui.set": null, "ui.window": null, "ui.key": null, "settings.all": { check: false, ...more.settings }, "commands.hotkeyList": [],
    "ui.toast": async ({ text }: any) => void toasts.push(text), "ui.open": async (data: any) => void opened.push(data),
    "program.run": async (data: any) => (ran.push(data), data.args[0] === "remove" && (await more.hold), { code: 0, out: JSON.stringify(answers[data.args[0]] ?? true), err: "" }),
    "program.start": async ({ name }: any) => (started.push(name), started.length), "program.stop": async ({ id }: any) => void stopped.push(id),
  };
  const it = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 1080, height: 700, host: { handlers } } as never);
  await it.wait(50);
  await it.host.send("run", { command, input } as never);
  await it.wait(120);
  const line = (message: unknown) => it.host.send("program.line", { id: started.length, line: JSON.stringify(message) } as never);
  return { app: it, ran, started, stopped, opened, toasts, line, removed: () => ran.filter((one) => one.args[0] === "remove") };
}

test("只看表、只卸载的人，不联网查新版本", async () => {
  const { started, ran } = await start("desk");
  expect([started, ran.map((one) => one.args[0]).sort()]).toEqual([[], ["apps", "canundo"]]);
});
test("卸载：先列清单，点头以前什么都不动；认不准的不勾；卸完能撤销", async () => {
  const { app, removed, ran } = await start("desk");
  await app.press("label:画图");
  await app.press("label:卸载…");
  await app.waitFor("缓存");
  expect(removed()).toEqual([]);
  await app.press("label:先不卸");
  await app.press("label:卸载…");
  await app.waitFor("缓存");
  expect(removed()).toEqual([]);
  await app.press("label:移到废纸篓");
  await app.wait(80);
  expect(removed()[0]!.args).toEqual(["remove", "/Applications/画图.app"]);
  expect(removed().map((one) => JSON.parse(one.input!))).toEqual([["/Applications/画图.app", "/Users/x/Library/Caches/huatu"]]);
  await app.press("label:撤销");
  await app.wait(50);
  expect(ran.filter((one) => one.args[0] === "undo").length).toBe(1);
});
test("一件没做完，不开始下一件：撤销的记录不会被盖掉", async () => {
  let release = () => {};
  const { app, ran, toasts } = await start("desk", { id: "clean", text: "/Applications/画图.app" }, { hold: new Promise<void>((go) => (release = go)) });
  await app.waitFor("缓存");
  await app.press("label:移到废纸篓");
  await app.host.send("run", { command: "undo", input: null } as never);
  await app.wait(50);
  expect(ran.some((one) => one.args[0] === "undo")).toBe(false);
  expect(toasts.length).toBe(1);
  release();
  await app.waitFor("label:撤销");
});
test("没卸掉就照实说，清单还在", async () => {
  const { app, toasts, removed } = await start("desk", { id: "clean", text: "/Applications/画图.app" }, { removed: { moved: [], failed: ["/Applications/画图.app"], gone: false } });
  await app.waitFor("缓存");
  expect(removed()).toEqual([]);
  await app.press("label:移到废纸篓");
  await app.wait(80);
  expect(toasts).toEqual(["“画图”没有卸掉"]);
  expect(app.shows("缓存")).toBe(true);
});
test("命令：看新版本直接开始查，关了窗口没查完就停", async () => {
  const command = await start("updates");
  expect(command.opened).toEqual([{ command: "desk", input: { id: "updates" } }]);
  const { app, started, stopped, line } = await start("desk", { id: "updates" });
  expect(started).toEqual(["updates"]);
  await line({ count: 3 });
  await line({ app: up("画图", true) });
  await line({ app: up("音乐", false) });
  await app.waitFor("label:画图");
  expect(app.shows("label:音乐")).toBe(false);
  await app.window("desk-desk").pressClose();
  await app.wait(50);
  expect(stopped).toEqual([1]);
});
test("设成一打开就查，就查", async () => {
  expect((await start("desk", null, { settings: { check: true } })).started).toEqual(["updates"]);
});
