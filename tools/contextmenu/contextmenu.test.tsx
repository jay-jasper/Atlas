import { expect, open, test } from "nsh/test";

/** 全是假的：不往“服务”里放东西。`asked` 是每次要放哪几项。 */
async function start(settings: Record<string, unknown> = {}, placed: string[] = [], missing: string[] = [], os = "macos") {
  const asked: any[][] = [];
  const did: string[] = [];
  let now = placed;
  const handlers = {
    "tool.ready": null, "tool.left": null, "ui.set": null, "ui.toast": async ({ text }: any) => void did.push(text), "ui.key": null, "settings.all": settings,
    "settings.apps": async () => ((settings.apps as string[]) ?? []).map((id) => ({ id, name: id.split(".").at(-1), icon: null })),
    "menus.list": async () => now,
    "menus.install": async ({ items }: any) => (asked.push(items), (now = items.map((item: any) => item.id).filter((id: string) => !missing.includes(id)))),
    "menus.clear": async () => (did.push("clear"), (now = []), null),
  };
  const app: any = await open("./App.tsx", { platform: os, locale: "zh-CN", width: 680, height: 900, host: { handlers } } as never);
  await app.wait(80);
  const run = async () => { await app.host.send("run", { command: "items", input: null }); await app.wait(80); };
  return { app, asked, did, run, ids: () => asked.map((items) => items.map((item) => item.id).join()) };
}

test("刚装好什么都不做；开了一项只放那一项，关了就去掉", async () => {
  const { app, asked, ids, run } = await start();
  await run();
  expect(asked).toEqual([]);
  await app.press("label:复制文件名");
  await app.wait(50);
  expect(asked[0]).toEqual([{ id: "name", title: "复制文件名", icon: "NSTouchBarTagIconTemplate", action: { copy: "name" } }]);
  expect(app.shows("text:需要安装“扫码快传”")).toBe(true);
  await app.press("label:复制文件名");
  await app.wait(50);
  expect(ids()).toEqual(["name", ""]);
});
test("换了应用就把菜单改对，开着的留着", async () => {
  const { app, asked, ids } = await start({}, ["path"]);
  const settings = { apps: ["com.apple.TextEdit"], terminal: "com.apple.Terminal" };
  const next = await start(settings, ["path", "terminal"]);
  await app.host.send("settings", { apps: [] } as never);
  await app.wait(50);
  expect(ids()).toEqual(["path"]);
  expect(asked[0]![0].action).toEqual({ copy: "path" });
  await next.app.host.send("settings", { ...settings, terminal: "com.googlecode.iterm2" } as never);
  await next.app.wait(50);
  expect(next.ids()).toEqual(["path,terminal,open.com.apple.TextEdit"]);
  expect(next.asked[0]!.slice(1).map((item) => item.action)).toEqual([{ open: "com.googlecode.iterm2", folder: true }, { open: "com.apple.TextEdit" }]);
  expect(next.asked[0]![2].title).toBe("用“TextEdit”打开");
});
test("没装那个终端就说一声；停用以前全部去掉", async () => {
  const { app, did, run } = await start({}, [], ["terminal"]);
  await run();
  await app.press("label:在终端中打开");
  await app.wait(50);
  expect(did).toEqual(["未安装此终端，请在设置中选择其他终端"]);
  await app.host.send("leave", null);
  await app.wait(50);
  expect(did.at(-1)).toBe("clear");
});
test("Windows 上默认用 Windows 终端，说清楚菜单在哪", async () => {
  const { app, asked, run } = await start({}, [], [], "windows");
  await run();
  await app.press("label:在终端中打开");
  await app.wait(50);
  expect(asked[0]![0].action).toEqual({ open: "wt.exe", folder: true });
  expect(app.shows("右键点击文件或文件夹即可看到。在 Windows 11 上需先选择“显示更多选项”。")).toBe(true);
});
