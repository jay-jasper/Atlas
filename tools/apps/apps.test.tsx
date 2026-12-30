import { expect, open, test } from "nsh/test";
import { ago, type App, brewLine, grouped, idle, merge, NOBODY, rows, type State, type Update, type Wanted } from "./list";

const DAY = 86_400_000;
const app = (name: string, size: number | undefined, more: Partial<App> = {}): App => ({ path: `/Applications/${name}.app`, id: `com.example.${name}`, name, find: name.toLowerCase(), version: "1.0", size, running: false, icon: "", ...more });
const APPS = [app("画图", 500, { used: Date.now() - 2 * DAY, find: "画图\nhuatu\nht" }), app("音乐", 900, { running: true, used: Date.now() }), app("旧游戏", 3000)];
const app2 = app("新来的", 10);
const up = (name: string, state: State, more: Partial<Update> = {}): Update => ({ path: `/Applications/${name}.app`, name, version: "1.0", state, found: "2.0", from: "App Store", ...more });
const item = (path: string, what: string, more: object = {}) => ({ path, what, sort: "own", proof: "名字就是它的编号", sure: true, size: 20, admin: false, ...more });
const LEFT = [item("/Applications/画图.app", "应用", { proof: "", size: 500 }), item("/Users/x/Library/Caches/huatu", "缓存"), item("/Users/x/Library/Group Containers/shared", "数据", { sort: "shared", proof: "“音乐”也在用", sure: false }), item("/Users/x/Library/Containers/huatu", "网页数据", { sure: false, size: undefined })];

const fold = (all: Update[]) => Object.fromEntries(all.map((u) => [u.path, u]));
test("表：查到的并到同一行，按大小、上次用、名字排，没有数的在最后，能打拼音", () => {
  const all = merge(APPS, fold([up("画图", "newer"), up("音乐", "same"), up("旧游戏", "none", { found: undefined }), { path: "brew:jq", name: "jq", version: "1.6", state: "newer", found: "1.7" }]));
  const names = (more: Partial<Wanted>, quiet = NOBODY) => rows(all, { which: "all", text: "", by: "size", down: true, ...more }, quiet).map((row) => row.name);
  expect(names({})).toEqual(["旧游戏", "音乐", "画图", "jq"]);
  expect(names({ by: "used", down: false }).slice(0, 2)).toEqual(["画图", "音乐"]);
  expect(names({ by: "used", down: true }).slice(0, 2)).toEqual(["音乐", "画图"]);
  expect(names({ text: "HT" })).toEqual(["画图"]);
  expect(names({ which: "newer" })).toEqual(["旧游戏", "画图", "jq"]);
  // 不看它的更新；这一版不提醒的命令行程序，全部那页也不留
  expect(names({ which: "newer" }, { skipped: {}, ignored: ["com.example.画图"] })).toEqual(["旧游戏", "jq"]);
  expect(names({}, { skipped: { "brew:jq": "1.7" }, ignored: [] })).toEqual(["旧游戏", "音乐", "画图"]);
});
test("自己更新过的，昨天查的就不算数了", () => {
  expect(merge([app("画图", 1, { version: "2.0" })], fold([up("画图", "newer")]))[0]!.update).toBe(undefined);
});
test("有新版本那页：比不出来、没问成、没处查、不提醒的分开", () => {
  const apps = ["甲", "乙", "丙", "丁", "戊"].map((name) => app(name, 1));
  const all = merge(apps, fold([up("甲", "newer"), up("乙", "unlike"), up("丙", "failed"), up("丁", "none"), up("戊", "newer")]));
  const quiet = { skipped: { "/Applications/戊.app": "2.0" }, ignored: [] };
  expect(grouped(rows(all, { which: "newer", text: "", by: "name", down: false }, quiet), quiet).map((one) => ("group" in one ? one.group : one.row.name))).toEqual(["newer", "甲", "unlike", "乙", "failed", "丙", "none", "丁", "skipped", "戊"]);
});
test("很久没用：半年没开过才算，开着的、没有记录的不算；命令合成一条", () => {
  const now = Date.now();
  expect([idle({ used: now - 200 * DAY, running: false }), idle({ used: now - 200 * DAY, running: true }), idle({ used: now - 100 * DAY, running: false }), idle({ running: false })]).toEqual([true, false, false, false]);
  expect([ago(undefined), ago(now - 1000, now), ago(now - 59 * DAY, now), ago(now - 90 * DAY, now), ago(now - 800 * DAY, now)]).toEqual(["", "今天", "59 天前", "3 个月前", "2 年前"]);
  const copy = (command: string) => ({ path: command, name: "", version: "1", update: up("", "newer", { go: { copy: command } }) });
  expect(brewLine([copy("brew upgrade --cask a"), copy("brew upgrade jq"), copy("brew upgrade --cask b")])).toBe("brew upgrade --cask a b && brew upgrade jq");
});

/** 假的程序：什么应用也不会真的卸。 */
async function start(command: string, input: object | null = null, more: { settings?: object; told?: object[]; hold?: Promise<unknown>; plan?: object; past?: object[]; last?: object } = {}) {
  const ran: string[][] = [];
  const [started, stopped, opened, toasts]: [{ name: string; args: string[] }[], number[], any[], string[]] = [[], [], [], []];
  const sent: any[] = [];
  let past = more.past ?? [];
  const answers: Record<string, () => unknown> = { history: () => past, icon: () => "", plan: () => ({ items: LEFT, list: true, ...more.plan }), restore: () => ((past = []), { back: 2, lost: 0, taken: 0, stuck: 0 }), last: () => more.last ?? {} };
  const line = (id: number, message: unknown) => it.host.send("program.line", { id, line: JSON.stringify(message) } as never).catch(() => {});
  const lines = (id: number, all: unknown[]) => all.forEach((one) => void line(id, one));
  const handlers = {
    "tool.ready": null, "ui.set": null, "ui.window": null, "ui.key": null, "settings.all": { check: false, ignore: [], ...more.settings }, "commands.hotkeyList": [],
    "ui.toast": async ({ text }: any) => void toasts.push(text), "ui.open": async (data: any) => void opened.push(data),
    "program.run": async ({ args }: any) => (ran.push(args), { code: 0, out: JSON.stringify(answers[args[0]]?.() ?? true), err: "" }),
    "program.start": async ({ name, args }: any) => {
      const id = started.push({ name, args });
      if (args[0] === "apps") setTimeout(() => lines(id, [{ apps: APPS.map(({ size, ...a }) => a) }, ...APPS.map((a) => ({ path: a.path, size: a.size })), { done: true }]), 5);
      return id;
    },
    "program.write": async ({ id, text }: any) => {
      sent.push(JSON.parse(text));
      void Promise.resolve(more.hold).then(() => lines(id, more.told ?? [{ moved: LEFT[0]!.path }, { moved: LEFT[1]!.path }, { done: true, gone: true }]));
      past = [{ id: "1", name: "画图", icon: "", at: Date.now(), all: 2, left: 2, size: 520, unknown: false }];
      return true;
    },
    "program.stop": async ({ id }: any) => void stopped.push(id),
  };
  const it = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 1100, height: 720, host: { handlers } } as never);
  await it.wait(50);
  await it.host.send("run", { command, input } as never);
  await it.wait(250);
  const asked = () => started.filter((one) => one.name === "updates");
  return { app: it, ran, started, asked, stopped, opened, toasts, sent, line: (message: unknown) => line(started.length, message) };
}
const PAINT = { id: "clean", text: "/Applications/画图.app" };

test("只看表、只卸载的人，不联网查新版本", async () => {
  const { asked, ran } = await start("desk");
  expect([asked(), ran.map((args) => args[0]).sort()]).toEqual([[], ["history", "last"]]);
});
test("卸载：先列清单，点头以前什么都不动；认不准的、没看过里面的不勾；卸完能放回去", async () => {
  const { app, sent, started, ran } = await start("desk");
  await app.press("label:画图");
  await app.press("label:卸载…");
  await app.waitFor("“音乐”也在用");
  await app.press("label:先不卸");
  await app.press("label:卸载…");
  await app.waitFor("缓存");
  expect(sent).toEqual([]);
  await app.press("label:移到废纸篓");
  await app.wait(250);
  expect(started.some((one) => one.args.join() === "remove,/Applications/画图.app")).toBe(true);
  expect(sent).toEqual([{ paths: ["/Applications/画图.app", "/Users/x/Library/Caches/huatu"] }]);
  await app.press("label:放回去");
  await app.wait(50);
  expect(ran.filter((args) => args[0] === "restore")).toEqual([["restore", "1"]]);
});
test("一件没做完，不开始下一件：记录不会被盖掉", async () => {
  let release = () => {};
  const { app, ran, toasts } = await start("desk", PAINT, { hold: new Promise<void>((go) => (release = go)), past: [{ id: "0", name: "旧的", icon: "", at: 1, all: 1, left: 1, size: 1, unknown: false }] });
  await app.waitFor("缓存");
  await app.press("label:移到废纸篓");
  await app.host.send("run", { command: "undo", input: null } as never);
  await app.wait(50);
  expect(ran.some((args) => args[0] === "restore")).toBe(false);
  expect(toasts.length).toBe(1);
  release();
  await app.wait(250);
  await app.waitFor("“画图”卸载好了，都在废纸篓里");
});
test("没卸掉就照实说，清单还在，写着为什么", async () => {
  const { app, toasts, sent } = await start("desk", PAINT, { told: [{ failed: LEFT[0]!.path, why: "系统不让动" }, { done: true, gone: false }] });
  await app.waitFor("缓存");
  expect(sent).toEqual([]);
  await app.press("label:移到废纸篓");
  await app.wait(250);
  expect(toasts).toEqual(["“画图”没有卸掉"]);
  expect([app.shows("缓存"), app.shows("系统不让动")]).toEqual([true, true]);
});
test("Homebrew 装的给命令，应用不在这里卸；查不清的先停下，一项都不勾", async () => {
  const known = await start("desk", PAINT, { plan: { brew: { token: "huatu", command: "brew uninstall --cask huatu" } } });
  await known.app.waitFor("brew uninstall --cask huatu");
  await known.app.press("label:移到废纸篓");
  await known.app.wait(50);
  expect(known.sent).toEqual([{ paths: ["/Users/x/Library/Caches/huatu"] }]);
  const unsure = await start("desk", PAINT, { plan: { brew: { why: "有同名的记录", command: "brew list --cask" } } });
  await unsure.app.waitFor("一项都没勾");
});
test("命令：看新版本直接开始查，关了窗口没查完就停", async () => {
  const command = await start("updates");
  expect(command.opened).toEqual([{ command: "desk", input: { id: "updates" } }]);
  const { app, asked, started, stopped, line } = await start("desk", { id: "updates" });
  expect(asked().length).toBe(1);
  const id = started.findIndex((one) => one.name === "updates") + 1;
  const tell = (message: unknown) => app.host.send("program.line", { id, line: JSON.stringify(message) } as never);
  await tell({ count: 3 });
  await tell({ app: up("画图", "newer") });
  await tell({ app: up("音乐", "same") });
  await app.waitFor("label:画图");
  expect(app.shows("label:音乐")).toBe(false);
  await app.window("desk-desk").pressClose();
  await app.wait(50);
  expect(stopped.includes(id)).toBe(true);
  void line;
});
test("设成一打开就查，就查；一天内查过的直接用", async () => {
  expect((await start("desk", null, { settings: { check: true } })).asked().length).toBe(1);
  const { app, asked } = await start("desk", null, { last: { at: Date.now(), apps: [up("画图", "newer")] } });
  await app.waitFor("1 个有新版本");
  expect(asked()).toEqual([]);
});
test("拖进来就列清单，不认识的说明白", async () => {
  const { app, toasts } = await start("desk");
  await app.dropFiles("label:画图", ["file:///Applications/%E7%94%BB%E5%9B%BE.app/"]);
  await app.waitFor("一定是它的");
  await app.dropFiles("label:画图", ["file:///Users/x/Downloads/a.app"]);
  await app.wait(50);
  expect(toasts).toEqual(["只能卸“应用程序”文件夹里的应用"]);
});
test("窗口关了再开，列表还会更新", async () => {
  const { app, started } = await start("desk");
  await app.window("desk-desk").pressClose();
  await app.wait(50);
  APPS.push(app2);
  try {
    await app.host.send("run", { command: "desk", input: null } as never);
    await app.wait(50);
    await app.wait(250);
    expect(started.filter((one) => one.args[0] === "apps").length).toBe(2);
    expect(app.shows("label:新来的")).toBe(true);
  } finally {
    APPS.pop();
  }
});
