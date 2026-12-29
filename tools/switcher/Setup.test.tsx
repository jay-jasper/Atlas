import { open, expect, test } from "nsh/test";

async function start(settings: Record<string, unknown> = {}, pictures = true) {
  const said: [string, any][] = [];
  let count = 0;
  const handlers = {
    "tool.ready": null, "ui.set": null, "ui.window": null, "ui.toast": null, "ui.close": null, "settings.all": { on: true, key: "alt", dock: false, ignore: ["a.game"], ...settings }, "settings.apps": [],
    "settings.set": async (data: unknown) => (said.push(["set", data]), null),
    "program.start": async (data: any) => (said.push(["start", data.name]), ++count),
    "program.write": async (data: any) => (said.push(["write", JSON.parse(data.text)]), true),
    "program.stop": async (data: any) => (said.push(["stop", data.id]), null),
    "program.run": async ({ args }: any) => {
      said.push(["run", args]);
      const out = args[0] === "windows" ? [{ id: 7, title: "第三章", app: "备忘录", icon: "", minimized: false, find: "第三章 备忘录\ndisanzhangbeiwanglu\ndszbwl" }, { id: 8, title: "", app: "Safari", icon: "", minimized: true, find: "safari\nsafari\ns" }] : args[0] === "pictures" ? pictures || args[1] === "ask" : true;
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
  expect(of("write")).toEqual([{ on: true, ignore: ["a.game"], key: "alt" }]);
  await app.host.send("settings", { on: true, key: "alt", dock: true, ignore: [] } as never);
  await app.waitUntil(() => of("start").length === 2);
  expect(of("start")[1]).toBe("dockpeek");
  await app.host.send("program.line", { id: 2, line: '{"ready":true}' } as never);
  await app.waitUntil(() => of("write").filter((m) => !m.key).length >= 2);
  expect(of("write").at(-1)).toEqual({ on: true, ignore: [] });
  await app.host.send("settings", { on: false, key: "alt", dock: false, ignore: [] } as never);
  await app.waitUntil(() => of("stop").length === 2);
  expect(of("stop").sort()).toEqual([1, 2]);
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
  expect(of("set")).toEqual([{ id: "dock", value: true }, { id: "key", value: "cmd" }]);
  await app.press("label:让 Atlas 录屏");
  await app.waitUntil(() => of("run").some((args) => args[1] === "ask"));
});
