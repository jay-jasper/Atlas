import { open, expect, test } from "nsh/test";

async function start(settings: Record<string, unknown> = {}, pictures = true, broken = "") {
  const said: [string, any][] = [];
  let count = 0;
  const handlers = {
    "tool.ready": null, "ui.set": null, "ui.window": null, "ui.toast": null, "ui.close": null, "settings.all": { on: true, key: "alt", dock: false, ignore: ["a.game"], ...settings }, "settings.apps": [],
    "settings.set": async (data: unknown) => (said.push(["set", data]), null),
    "db.run": async (steps: any) => (said.push(["db", steps]), steps.map(() => [])), "program.start": async (data: any) => (said.push(["start", data.name]), ++count),
    "program.write": async (data: any) => (said.push(["write", JSON.parse(data.text)]), true),
    "program.stop": async (data: any) => (said.push(["stop", data.id]), null),
    "program.run": async ({ args }: any) => {
      said.push(["run", args]);
      if (broken && args[0] === "windows") return { code: 1, out: "", err: broken };
      const out = args[0] === "windows" ? [{ id: 7, title: "第三章", app: "备忘录", icon: "", spot: "here", find: "第三章 备忘录\ndisanzhangbeiwanglu\ndszbwl" }, { id: 8, title: "", app: "Safari", icon: "", spot: "full", find: "safari\nsafari\ns" }, { id: 9, title: "", app: "计算器", icon: "", spot: "empty", find: "计算器\njisuanqi\njsq" }] : args[0] === "pictures" ? pictures || args[1] === "ask" : true;
      return { code: 0, out: JSON.stringify(out), err: "" };
    },
  };
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 1040, height: 720, host: { handlers } } as never);
  await app.wait(50);
  const of = (name: string) => said.filter(([one]) => one === name).map(([, data]) => data);
  return { app, of };
}

test("默认只开切换器；程序坞预览打开才运行，关了就停；它意外重启以后再说一遍设置", async () => {
  const { app, of } = await start();
  expect(of("start")).toEqual(["switcher"]);
  const first = of("write")[0];
  expect([first.on, first.ignore, first.key, first.away, first.point, first.habits, first.skin.accent.startsWith("#")]).toEqual([true, ["a.game"], "alt", true, true, {}, true]);
  await app.host.send("settings", { on: true, key: "alt", dock: true, ignore: [] } as never);
  await app.waitUntil(() => of("start").length === 2);
  expect(of("start")[1]).toBe("dockpeek");
  await app.host.send("program.line", { id: 2, line: '{"ready":true}' } as never);
  await app.waitUntil(() => of("write").filter((m) => !m.key).length >= 2);
  expect(of("write").at(-1)).toMatchObject({ on: true, ignore: [], away: true });
  await app.host.send("settings", { on: false, key: "alt", dock: false, ignore: [] } as never);
  await app.waitUntil(() => of("stop").length === 2);
  expect(of("stop").sort()).toEqual([1, 2]);
});
test("再点一次就隐藏：没开预览也能单独用，两样都关才停；让出按键的名单、没窗口的应用告诉切换器", async () => {
  const { app, of } = await start({ yield: ["com.utmapp.UTM"], bare: false });
  expect([of("write")[0].yield, of("write")[0].bare]).toEqual([["com.utmapp.UTM"], false]);
  await app.host.send("settings", { on: true, key: "alt", dock: false, again: true, ignore: [] } as never);
  await app.waitUntil(() => of("start").length === 2);
  await app.waitUntil(() => of("write").some((m) => m.again));
  expect(of("write").find((m) => m.again)).toMatchObject({ peek: false, again: true });
  await app.host.send("settings", { on: true, key: "alt", dock: false, again: false, ignore: [] } as never);
  await app.waitUntil(() => of("stop").length === 1);
  expect(of("stop")).toEqual([2]);
});
test("让出按键的名单：没装的收着，能展开、能去掉", async () => {
  const { app, of } = await start({ yield: ["com.utmapp.UTM", "tv.parsec.www"] });
  await app.host.send("run", { command: "setup", input: null });
  await app.waitFor("还有 2 个常见的，装上就算");
  expect(app.shows("UTM")).toBe(false);
  await app.press("还有 2 个常见的，装上就算");
  await app.press("label:去掉 UTM");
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
  await app.press("label:b w l 打字就找，中文名打拼音或首字母");
  expect(cards()).toEqual(["购物清单"]);
  await app.press("label:Esc 不换了");
  await app.press("label:Q Q 按两下，退出这个应用");
  expect(cards()).toHaveLength(3);
  expect(app.shows("再按一次 Q，退出“备忘录”")).toBe(true);
  await app.press("label:Q Q 按两下，退出这个应用");
  expect(cards()).toEqual(["城市漫步路线", "收件箱"]);
  await app.press("role:switch[程序坞预览]");
  await app.press("role:radio[⌘ Tab，代替系统的]");
  await app.press("role:switch[也列别的桌面和全屏的窗口]");
  await app.press("role:switch[鼠标指到就选中]");
  expect(of("set")).toEqual([{ id: "dock", value: true }, { id: "key", value: "cmd" }, { id: "away", value: false }, { id: "point", value: false }]);
  await app.press("role:radio[60]");
  expect([app.shows("id:crowd"), app.shows("id:overlay")]).toEqual([true, false]);
  await app.press("label:Esc 不换了");
  expect(app.shows("id:overlay")).toBe(true);
  await app.press("label:让 Atlas 录屏");
  await app.waitUntil(() => of("run").some((args) => args[1] === "ask"));
});
test("记住打过的字选了谁，下次告诉程序；不存窗口标题", async () => {
  const { app, of } = await start();
  await app.host.send("program.line", { id: 1, line: '{"learn":"bwl","app":"com.notes"}' } as never);
  await app.waitUntil(() => of("write").at(-1).habits.bwl === "com.notes");
  expect(JSON.stringify(of("db")).includes("com.notes")).toBe(true);
});
test("找一个窗口：列不出来和没有找到分开说；不要别的桌面时少要一样", async () => {
  const { app, of } = await start({ away: false }, true, "应用没有回话");
  await app.host.send("run", { command: "windows", input: null });
  await app.waitFor("列不出窗口：应用没有回话");
  expect(of("run").at(-1)).toEqual(["windows", "--here", "a.game"]);
});
