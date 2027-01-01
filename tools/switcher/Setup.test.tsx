import { open, expect, test } from "nsh/test";

const WINDOWS = [
  { id: 7, title: "第三章", app: "com.notes", name: "备忘录", icon: "", spot: "here", find: "第三章 备忘录\ndisanzhangbeiwanglu\ndszbwl" },
  { id: 8, title: "", app: "com.apple.Safari", name: "Safari", icon: "", spot: "full", find: "safari\nsafari\ns" },
  { id: 9, title: "", app: "com.apple.calculator", name: "计算器", icon: "", spot: "empty", find: "计算器\njisuanqi\njsq" },
];
async function start(settings: Record<string, unknown> = {}, pictures = true, broken = "", os = "macos") {
  const said: [string, any][] = [];
  const note = (name: string, answer: unknown = null) => async (data: unknown) => (said.push([name, data]), answer);
  const handlers = {
    "tool.ready": null, "ui.set": null, "ui.window": null, "ui.toast": null, "ui.close": null, "ui.guide": null, "tool.problem": note("problem"), "settings.all": { on: true, key: "alt", dock: false, ignore: ["a.game"], ...settings }, "settings.apps": [],
    "settings.set": note("set"), "db.run": async (steps: any) => steps.map(() => []),
    "windows.switcher": note("switcher"), "windows.dock": note("dock"), "job.tell": note("tell", true), "job.stop": note("stop"),
    "windows.all": async (data: unknown) => { said.push(["all", data]); if (broken) throw new Error(broken); return WINDOWS; },
    "windows.go": note("go", true), "windows.close": note("close", true), "screen.access": pictures, "screen.allow": note("allow", true),
  };
  const app = await open("./App.tsx", { platform: os, locale: "zh-CN", width: 1040, height: 720, host: { handlers } } as never);
  await app.wait(50);
  const of = (name: string) => said.filter(([one]) => one === name).map(([, data]) => data);
  return { app, of };
}

test("默认只开切换器；程序坞预览打开才开，设置变了就换，关了就停", async () => {
  const { app, of } = await start();
  expect([of("switcher").length, of("dock").length]).toEqual([1, 0]);
  const { job, now } = of("switcher")[0];
  expect([now.key, now.ignore, now.away, now.bare, now.point, now.skin.accent.startsWith("#")]).toEqual(["alt", ["a.game"], true, true, true, true]);
  await app.host.send("settings", { on: true, key: "cmd", dock: true, ignore: [] } as never);
  await app.waitUntil(() => of("dock").length === 1 && of("tell").length > 0);
  expect(of("tell").at(-1)).toMatchObject({ id: job, keep: true, data: { key: "cmd", ignore: [] } });
  expect(of("dock")[0].now).toMatchObject({ peek: true, again: false, ignore: [], away: true });
  await app.host.send("settings", { on: false, key: "cmd", dock: false, ignore: [] } as never);
  await app.waitUntil(() => of("stop").length === 2);
  expect(of("stop").map((one) => one.id).sort()).toEqual([job, of("dock")[0].job].sort());
});
test("再点一次就隐藏：没开预览也能单独用，两样都关才停；让出按键的名单、没窗口的应用告诉切换器", async () => {
  const { app, of } = await start({ yield: ["com.utmapp.UTM"], bare: false });
  expect([of("switcher")[0].now.yield, of("switcher")[0].now.bare]).toEqual([["com.utmapp.UTM"], false]);
  await app.host.send("settings", { on: true, key: "alt", dock: false, again: true, ignore: [] } as never);
  await app.waitUntil(() => of("dock").length === 1);
  expect(of("dock")[0].now).toMatchObject({ peek: false, again: true });
  await app.host.send("settings", { on: true, key: "alt", dock: false, again: false, ignore: [] } as never);
  await app.waitUntil(() => of("stop").length === 1);
  expect(of("stop")[0].id).toBe(of("dock")[0].job);
});
test("Atlas 那边停了，改设置时重新开", async () => {
  const { app, of } = await start();
  await app.host.send("job", { id: of("switcher")[0].job, what: { ended: "failed:restarted" } } as never);
  await app.wait(30);
  await app.host.send("settings", { on: true, key: "cmd", dock: false, ignore: [] } as never);
  await app.waitUntil(() => of("switcher").length === 2);
  expect(of("switcher")[1].now.key).toBe("cmd");
});
test("让出按键的名单：没装的收着，能展开、能去掉", async () => {
  const { app, of } = await start({ yield: ["com.utmapp.UTM", "tv.parsec.www"] });
  await app.host.send("run", { command: "setup", input: null });
  await app.waitFor("还有 2 个常见应用，安装后自动生效");
  expect(app.shows("UTM")).toBe(false);
  await app.press("还有 2 个常见应用，安装后自动生效");
  await app.press("label:移除 UTM");
  expect(of("set")).toEqual([{ id: "yield", value: ["tv.parsec.www"] }]);
});
test("命令 dock 换成相反的", async () => {
  const { app, of } = await start();
  await app.host.send("run", { command: "dock", input: null });
  await app.waitUntil(() => of("set").length > 0);
  expect(of("set")).toEqual([{ id: "dock", value: true }]);
});
test("找一个窗口：中文名打首字母", async () => {
  const { app } = await start();
  await app.host.send("run", { command: "windows", input: null });
  await app.waitFor("第三章");
  expect(app.shows("Safari，全屏")).toBe(true);
  expect(app.shows("没有窗口")).toBe(true);
  await app.host.send("query", { text: "bwl" } as never);
  await app.waitUntil(() => !app.shows("Safari"));
  expect(app.shows("第三章")).toBe(true);
});
test("设置窗口：点键，画里照着动；开关、换键都存；没给录屏时能去要", async () => {
  const { app, of } = await start({}, false);
  await app.host.send("run", { command: "setup", input: null });
  await app.waitFor("id:overlay");
  const cards = () => ["城市漫步路线", "购物清单", "收件箱"].filter((title) => app.shows(`id:overlay >> ${title}`));
  await app.press("label:b w l 输入以查找，中文名支持拼音或首字母");
  expect(cards()).toEqual(["购物清单"]);
  await app.press("label:Esc 取消");
  await app.press("label:Q Q 按两次退出此应用");
  expect(cards()).toHaveLength(3);
  expect(app.shows("再按一次 Q 以退出“备忘录”")).toBe(true);
  await app.press("label:Q Q 按两次退出此应用");
  expect(cards()).toEqual(["城市漫步路线", "收件箱"]);
  await app.press("role:switch[程序坞预览]");
  await app.press("role:radio[⌘ Tab，代替系统自带的]");
  await app.press("role:switch[包括其他桌面和全屏的窗口]");
  await app.press("role:switch[鼠标指向时选中]");
  expect(of("set")).toEqual([{ id: "dock", value: true }, { id: "key", value: "cmd" }, { id: "away", value: false }, { id: "point", value: false }]);
  await app.press("role:radio[60]");
  expect([app.shows("id:crowd"), app.shows("id:overlay")]).toEqual([true, false]);
  await app.press("label:Esc 取消");
  expect(app.shows("id:overlay")).toBe(true);
  await app.press("label:允许录屏…");
  await app.waitUntil(() => of("allow").length === 1);
});
test("找一个窗口：列不出来和没有找到分开说；不要别的桌面时少要一样", async () => {
  const { app, of } = await start({ away: false }, true, "limit:time");
  await app.host.send("run", { command: "windows", input: null });
  await app.waitFor("无法列出窗口：等待时间过长，已停止");
  expect(of("all").at(-1)).toMatchObject({ away: false, bare: true, ignore: ["a.game"] });
});
test("找一个窗口：选了就切过去", async () => {
  const { app, of } = await start();
  await app.host.send("run", { command: "windows", input: null });
  await app.waitFor("第三章");
  await app.press("第三章");
  await app.waitUntil(() => of("go").length === 1);
  expect(of("go")[0].id).toBe(7);
});
test("Windows 上只有换窗口：不碰任务栏，不列没窗口的应用，没有的选项不出来", async () => {
  const { app, of } = await start({ key: "cmd", dock: true, again: true }, true, "", "windows");
  expect([of("switcher")[0].now.key, of("switcher")[0].now.bare, of("dock").length]).toEqual(["alt", false, 0]);
  await app.host.send("run", { command: "setup", input: null });
  await app.waitFor("id:overlay");
  expect([app.shows("role:switch[程序坞预览]"), app.shows("role:radio[⌘ Tab，代替系统自带的]"), app.shows("允许录屏…"), app.shows("role:switch[包括其他桌面和全屏的窗口]")]).toEqual([false, false, false, true]);
});
