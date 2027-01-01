import { expect, open, test } from "nsh/test";
import { ago, type App, brewLine, grouped, idle, merge, NOBODY, rows, type State, type Update, type Wanted, wingetLine } from "./list";

const DAY = 86_400_000;
const app = (name: string, size: number | undefined, more: Partial<App> = {}): App => ({ path: `/Applications/${name}.app`, id: `com.example.${name}`, name, find: name.toLowerCase(), version: "1.0", size, running: false, icon: "", ...more });
const APPS = [app("画图", 500, { used: Date.now() - 2 * DAY, find: "画图\nhuatu\nht" }), app("音乐", 900, { running: true, used: Date.now() }), app("旧游戏", 3000)];
const app2 = app("新来的", 10);
const up = (name: string, state: State, more: Partial<Update> = {}): Update => ({ path: `/Applications/${name}.app`, name, version: "1.0", state, found: "2.0", from: "store", ...more });
const item = (path: string, what: string, more: object = {}) => ({ path, what, sort: "own", proof: { kind: "id" }, sure: true, size: 20, admin: false, ...more });
const LEFT = [item("/Applications/画图.app", "app", { proof: { kind: "app" }, size: 500 }), item("/Users/x/Library/Caches/huatu", "cache"), item("/Users/x/Library/Group Containers/shared", "data", { sort: "shared", proof: { kind: "group", by: "音乐" }, sure: false }), item("/Users/x/Library/Containers/huatu", "web", { sure: false, size: undefined })];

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

/** 假的 Atlas：什么应用也不会真的卸，也不联网。 */
async function start(command: string, input: object | null = null, more: { settings?: object; told?: object[]; gone?: boolean; hold?: Promise<unknown>; plan?: object; past?: object[]; last?: object; makers?: object; brew?: boolean; /** 量大小要等 5 秒，只在要看它的那条里开。 */ sizes?: boolean; platform?: string; apps?: App[]; /** 卸完没有留下能放回去的。 */ stays?: boolean; /** 查新版本时的报错。 */ refuse?: string } = {}) {
  /** 找 Atlas 做过的，`updates` 一直等到 `finish`。 */
  const ran: { name: string; data: any }[] = [];
  const [stopped, opened, toasts, kept]: [string[], any[], string[], Record<string, any>] = [[], [], [], {}];
  let past = more.past ?? [];
  let finish = () => {};
  /** 做到一半的几件：`pump` 先把中途的话说完，再答做好了。`send` 会等所有没答的，所以不等它。 */
  const mail: (() => Promise<void>)[] = [];
  const say = async (id: string, ...all: unknown[]) => { for (const what of all) { void it.host.send("job", { id, what: { say: what } } as never).catch(() => {}); await it.wait(30); } };
  const later = (id: string, ...all: unknown[]) => new Promise<void>((go) => mail.push(async () => { await say(id, ...all); go(); }));
  const pump = async () => { for (let n = 0; n < 3; n++) { for (const one of mail.splice(0)) await one(); await it.wait(60); } };
  const note = (name: string, answer: (data: any) => unknown) => ({ [name]: async (data: any) => (ran.push({ name, data }), answer(data)) });
  const values: Record<string, unknown> = { updates: more.last, makers: more.makers };
  const handlers = {
    "tool.ready": null, "ui.set": null, "ui.window": null, "ui.key": null, "settings.all": { check: false, ignore: [], ...more.settings }, "commands.hotkeyList": [],
    "ui.toast": async ({ text }: any) => void toasts.push(text), "ui.open": async (data: any) => void opened.push(data),
    "db.run": async (steps: any[]) => steps.map(({ sql, params }) => (sql.startsWith("SELECT value") ? (values[params[0]] ? [{ value: JSON.stringify(values[params[0]]) }] : []) : (sql.startsWith("INSERT") && (kept[params[0]] = JSON.parse(params[1])), []))),
    "job.stop": async ({ id }: any) => void stopped.push(id),
    ...note("apps.installed", () => (more.apps ?? APPS).map(({ size, icon, ...a }) => a)),
    ...note("apps.details", async ({ job, size }) => { if (size && more.sizes) await later(job, APPS.map((a) => ({ path: a.path, size: a.size }))); return null; }),
    ...note("apps.removed", () => past),
    ...note("apps.leftovers", ({ list }) => ({ items: LEFT, list: true, ...more.plan, ...(list ? { list: true } : {}) })),
    ...note("apps.remove", async ({ job }) => {
      await more.hold;
      await later(job, ...(more.told ?? [{ moved: LEFT[0]!.path }, { moved: LEFT[1]!.path }]));
      if (!more.stays) past = [{ id: "1", name: "画图", icon: "", at: Date.now(), all: 2, left: 2, size: 520, unknown: false }];
      return more.gone ?? true;
    }),
    ...note("apps.putBack", () => ((past = []), { back: 2, lost: 0, taken: 0, stuck: 0 })),
    ...note("apps.updates", async ({ job }) => { if (more.refuse) throw new Error(more.refuse); await later(job, { count: 3, brew: more.brew ?? false }); await new Promise<void>((go) => (finish = go)); return null; }),
    ...note("shell.run", () => ({ code: 0, err: "", out: JSON.stringify({ formulae: [{ name: "jq", installed_versions: ["1.6"], current_version: "1.7" }, { name: "held", pinned: true, installed_versions: ["1"], current_version: "2" }] }) })),
    ...note("links.open", () => true), ...note("apps.open", () => true), ...note("clipboard.write", () => null), ...note("files.reveal", () => true),
  };
  const it = await open("./App.tsx", { platform: more.platform ?? "macos", locale: "zh-CN", width: 1100, height: 720, host: { handlers } } as never);
  await it.wait(50);
  void it.host.send("run", { command, input } as never).catch(() => {});
  await it.wait(100);
  await pump();
  const of = (name: string) => ran.filter((one) => one.name === name).map((one) => one.data);
  return { app: it, of, stopped, opened, toasts, kept, say, pump, finish: () => finish() };
}
const PAINT = { id: "clean", text: "/Applications/画图.app" };

test("只看表、只卸载的人，不联网查新版本", async () => {
  const { app, of } = await start("desk", null, { sizes: true });
  await app.waitFor("3 个应用，共 4.4 KB");
  expect([of("apps.updates"), of("shell.run"), of("apps.leftovers"), of("apps.installed").length]).toEqual([[], [], [], 1]);
});
test("卸载：先列清单，点头以前什么都不动；认不准的、没看过里面的不勾；卸完能放回去", async () => {
  const { app, of, pump } = await start("desk");
  await app.press("label:画图");
  await app.press("label:卸载…");
  await app.waitFor("“音乐”也在使用");
  await app.press("label:暂不卸载");
  await app.press("label:卸载…");
  await app.waitFor("缓存");
  await app.waitFor("名称与应用编号一致");
  expect(of("apps.remove")).toEqual([]);
  await app.press("label:移到废纸篓");
  await pump();
  expect(of("apps.remove").map(({ job, ...rest }) => rest)).toEqual([{ app: "/Applications/画图.app", paths: ["/Applications/画图.app", "/Users/x/Library/Caches/huatu"] }]);
  await app.press("label:放回原处");
  await app.wait(50);
  expect(of("apps.putBack").map(({ id }) => id)).toEqual(["1"]);
});
test("一件没做完，不开始下一件：记录不会被盖掉", async () => {
  let release = () => {};
  const { app, of, toasts, pump } = await start("desk", PAINT, { hold: new Promise<void>((go) => (release = go)), past: [{ id: "0", name: "旧的", icon: "", at: 1, all: 1, left: 1, size: 1, unknown: false }] });
  await app.waitFor("缓存");
  await app.press("label:移到废纸篓");
  void app.host.send("run", { command: "undo", input: null } as never).catch(() => {});
  await app.wait(100);
  expect(of("apps.putBack")).toEqual([]);
  expect(toasts.length).toBe(1);
  release();
  await app.wait(50);
  await pump();
  await app.waitFor("“画图”已卸载，相关文件都在废纸篓中");
});
test("没卸掉就照实说，清单还在，写着为什么", async () => {
  const { app, toasts, of, pump } = await start("desk", PAINT, { told: [{ failed: LEFT[0]!.path, why: "denied:appManagement" }], gone: false });
  await app.waitFor("缓存");
  expect(of("apps.remove")).toEqual([]);
  await app.press("label:移到废纸篓");
  await pump();
  expect(toasts).toEqual(["未能卸载“画图”"]);
  expect([app.shows("缓存"), app.shows("系统阻止了此操作。请在“系统设置 › 隐私与安全性 › App 管理”中允许 Atlas，然后重试")]).toEqual([true, true]);
});
test("Homebrew 装的给命令，应用不在这里卸；查不清的先停下，一项都不勾", async () => {
  const known = await start("desk", PAINT, { plan: { brew: { token: "huatu", command: "brew uninstall --cask huatu" } } });
  await known.app.waitFor("brew uninstall --cask huatu");
  await known.app.press("label:移到废纸篓");
  await known.app.wait(50);
  expect(known.of("apps.remove").map(({ paths }) => paths)).toEqual([["/Users/x/Library/Caches/huatu"]]);
  const unsure = await start("desk", PAINT, { plan: { brew: { why: "sameName", command: "brew list --cask" } } });
  await unsure.app.waitFor("未选择任何项目");
});
test("命令：看新版本直接开始查，关了窗口没查完就停", async () => {
  const command = await start("updates");
  expect(command.opened).toEqual([{ command: "desk", input: { id: "updates" } }]);
  const { app, of, stopped, say, kept } = await start("desk", { id: "updates" });
  expect(of("apps.updates").length).toBe(1);
  const { job } = of("apps.updates")[0];
  await say(job, [{ ...up("画图", "newer"), id: "com.example.画图" }, { ...up("音乐", "same"), id: "com.example.音乐" }]);
  await app.waitFor("label:画图");
  expect(app.shows("label:音乐")).toBe(false);
  await app.window("desk-desk").pressClose();
  await app.wait(50);
  expect([stopped.includes(job), kept]).toEqual([true, {}]);
});
test("查完：记下来；换了开发者的提醒；有 Homebrew 的连命令行程序一起问，钉住的不算", async () => {
  const { app, of, say, finish, kept } = await start("desk", { id: "updates" }, { brew: true, makers: { "com.example.画图": "OLD" } });
  await say(of("apps.updates")[0].job, [{ ...up("画图", "newer", { go: { open: "macappstore://x" } }), id: "com.example.画图", team: "NEW" }]);
  finish();
  await app.wait(50);
  await app.waitFor("2 个应用有更新");
  await app.wait(50);
  expect([of("shell.run")[0].run, Object.keys(kept).sort(), kept.makers, kept.updates.apps.map((u: Update) => [u.name, u.signer === true]).sort()]).toEqual(["outdated", ["makers", "updates"], { "com.example.画图": "NEW" }, [["jq", false], ["画图", true]]]);
  expect(app.shows("label:held")).toBe(false);
  await app.press("label:画图");
  await app.waitFor("开发者签名与上次检查时不同。如果不是你自己更换的，请先到官网核实再更新。");
  await app.press("label:在 App Store 里打开");
  await app.wait(50);
  expect(of("links.open")).toEqual([{ url: "macappstore://x" }]);
});
test("设成一打开就查，就查；一天内查过的直接用", async () => {
  expect((await start("desk", null, { settings: { check: true } })).of("apps.updates").length).toBe(1);
  const { app, of } = await start("desk", null, { last: { at: Date.now(), apps: [up("画图", "newer")] } });
  await app.waitFor("1 个应用有更新");
  expect(of("apps.updates")).toEqual([]);
});
test("拖进来就列清单，不认识的说明白", async () => {
  const { app, toasts } = await start("desk");
  await app.dropFiles("label:画图", ["file:///Applications/%E7%94%BB%E5%9B%BE.app/"]);
  await app.waitFor("确定属于此应用");
  await app.dropFiles("label:画图", ["file:///Users/x/Downloads/a.app"]);
  await app.wait(50);
  expect(toasts).toEqual(["只能卸载“应用程序”文件夹中的应用"]);
});
test("窗口关了再开，列表还会更新", async () => {
  const { app, of } = await start("desk");
  await app.window("desk-desk").pressClose();
  await app.wait(50);
  APPS.push(app2);
  try {
    await app.host.send("run", { command: "desk", input: null } as never);
    await app.wait(250);
    expect(of("apps.installed").length).toBe(2);
    expect(app.shows("label:新来的")).toBe(true);
  } finally {
    APPS.pop();
  }
});

const BOX = "C:\\Apps\\Huatu\\huatu.exe";
const KEY = "HKCU\\Software\\Huatu";
const PAINT_WINDOWS = { id: "clean", text: BOX };
const WINDOWS = {
  platform: "windows",
  apps: [{ ...app("画图", 500), path: BOX, id: "huatu.exe" }, { ...app("便笺", 10), path: "shell:AppsFolder\\Notes_x!App", id: "Notes_x!App", by: "store" as const }],
  plan: { list: false, items: [
    item(BOX, "app", { proof: { kind: "app" }, size: 500, admin: true }), item("C:\\Apps\\Huatu", "app", { proof: { kind: "app" } }), item("C:\\Data\\Huatu", "data", { sort: "maybe", proof: { kind: "name" }, sure: false }),
    item(KEY, "settings"), item("C:\\ProgramData\\Huatu", "data", { admin: true, sure: false }),
  ] },
  told: [{ asking: true }, { moved: BOX }, { moved: "C:\\Apps\\Huatu" }, { moved: KEY }],
};
test("winget 的命令合成一条；对不上应用的也单独一行", () => {
  const copy = (id: string) => ({ path: id, name: "", version: "1", update: up("", "newer", { go: { copy: `winget upgrade --id ${id} --exact --source winget` } }) });
  expect([wingetLine([]), wingetLine([copy("Git.Git")]), wingetLine([copy("Git.Git"), copy("7zip.7zip")])]).toEqual(["", "winget upgrade --id Git.Git --exact --source winget", "winget upgrade Git.Git 7zip.7zip --source winget"]);
  expect(merge([], fold([{ ...up("运行库", "newer"), path: "winget:A.B" }, up("画图", "newer")])).map((row) => [row.name, row.id])).toEqual([["运行库", undefined]]);
});
test("Windows：先列清单；应用用自带的卸载程序卸，留下的一起清，能放回去", async () => {
  const { app, of, pump } = await start("desk", null, WINDOWS);
  await app.press("label:画图");
  await app.press("label:卸载…");
  await app.waitFor("设置（注册表）");
  expect(["安装文件夹", "需要管理员权限，无法在这里移除", "下载清单（2 MB）", "需要管理员密码"].map((text) => app.shows(text))).toEqual([true, true, false, false]);
  await app.waitFor("将打开应用自带的卸载程序。应用卸载后无法撤销，需要时只能重新安装。随后移除另外 2 项（40 B），这些可以放回原处。");
  // 注册表项不是文件，点了是复制位置；要管理员的点了也选不上
  await app.press(`label:复制位置 ${KEY}`);
  await app.press("label:在文件资源管理器中显示 C:\\Data\\Huatu");
  await app.wait(50);
  expect([of("clipboard.write"), of("files.reveal"), of("apps.remove")]).toEqual([[{ text: KEY }], [{ paths: ["C:\\Data\\Huatu"] }], []]);
  await app.press("label:卸载");
  await pump();
  await app.waitFor("“画图”已卸载，移除的文件和设置可以放回原处");
  expect(of("apps.remove").map(({ app, paths }) => [app, paths])).toEqual([[BOX, [BOX, "C:\\Apps\\Huatu", KEY]]]);
  await app.press("label:放回原处");
  await app.wait(50);
  expect(of("apps.putBack").map(({ id }) => id)).toEqual(["1"]);
});
test("Windows：应用不卸，装它的文件夹就不动", async () => {
  const { app, of, pump } = await start("desk", PAINT_WINDOWS, { ...WINDOWS, told: [{ moved: KEY }], gone: false });
  await app.waitFor("设置（注册表）");
  await app.press(`label:${BOX}`);
  await app.waitFor("只能与应用一起移除");
  await app.press("label:移除所选项目");
  await pump();
  expect(of("apps.remove").map(({ paths }) => paths)).toEqual([[KEY]]);
});
test("Windows：什么都没留下时，不拿上一次的来放回；没卸掉、没清掉的写明为什么", async () => {
  const old = [{ id: "0", name: "旧的", icon: "", at: 1, all: 1, left: 1, size: 1, unknown: false }];
  const only = await start("desk", PAINT_WINDOWS, { ...WINDOWS, plan: { list: false, items: WINDOWS.plan.items.slice(0, 1) }, past: old, stays: true });
  await only.app.press("label:卸载");
  await only.pump();
  await only.app.waitFor("“画图”已卸载");
  expect([only.app.shows("label:放回原处"), only.app.shows("label:可以放回 1")]).toEqual([false, true]);
  const failed = await start("desk", PAINT_WINDOWS, { ...WINDOWS, told: [{ failed: BOX, why: "failed:uninstall.none" }], gone: false });
  await failed.app.press("label:卸载");
  await failed.pump();
  await failed.app.waitFor("此应用没有登记卸载程序，请在设置的“安装的应用”中检查");
  expect(failed.toasts).toEqual(["未能卸载“画图”"]);
  const half = await start("desk", PAINT_WINDOWS, { ...WINDOWS, told: [{ moved: BOX }, { moved: KEY }, { failed: "C:\\Apps\\Huatu", why: "failed:recycle" }] });
  await half.app.press("label:卸载");
  await half.pump();
  await half.app.waitFor("应用已卸载。未能移除的项目需要你自行处理。");
  expect([half.app.shows("无法放入回收站，因此没有删除"), half.app.shows("label:卸载"), half.toasts]).toEqual([true, false, ["应用已卸载，但有 1 项未能移除"]]);
  // 看完关上，已经移除的还能放回
  await half.app.press("label:关闭 >> nth=1");
  await half.app.waitFor("“画图”已卸载，移除的文件和设置可以放回原处");
});
test("Windows：用 winget 查更新，给命令；商店应用带去商店", async () => {
  const { app, of, say, finish } = await start("desk", { id: "updates" }, WINDOWS);
  const line = (id: string) => `winget upgrade --id ${id} --exact --source winget`;
  await app.waitFor("winget 会一次返回全部结果，可能需要一两分钟");
  await say(of("apps.updates")[0].job, [
    { path: BOX, id: "huatu.exe", name: "画图", version: "1.0", state: "newer", found: "2.0", from: "winget", go: { copy: line("Some.Huatu") } },
    { path: "shell:AppsFolder\\Notes_x!App", id: "Notes_x!App", name: "便笺", version: "1.0", state: "none", from: "store", go: { open: "ms-windows-store://pdp/?PFN=Notes_x" } },
    { path: "winget:Some.Runtime", id: "Some.Runtime", name: "运行库", version: "1", state: "newer", found: "2", from: "winget", go: { copy: line("Some.Runtime") } },
  ]);
  finish();
  await app.waitFor("2 个应用有更新");
  await app.press("label:复制全部更新命令");
  await app.press("label:画图");
  await app.waitFor("来源：winget");
  await app.press("label:复制更新命令");
  await app.press("label:便笺");
  await app.waitFor("请在微软商店中检查更新");
  await app.press("label:在微软商店中打开");
  await app.wait(50);
  expect([of("clipboard.write").map(({ text }) => text), of("links.open"), of("shell.run")]).toEqual([["winget upgrade Some.Huatu Some.Runtime --source winget", line("Some.Huatu")], [{ url: "ms-windows-store://pdp/?PFN=Notes_x" }], []]);
});
test("Windows：没装 winget 就说怎么装", async () => {
  const { app, of } = await start("desk", null, { ...WINDOWS, settings: { check: true }, refuse: "unsupported:winget" });
  await app.waitFor("这台电脑未安装 winget。请从微软商店安装“应用安装程序”后重试");
  expect([of("apps.updates").length, app.shows("未能完成检查"), app.shows("label:重新检查")]).toEqual([1, true, true]);
});
