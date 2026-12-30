import { expect, open, test } from "nsh/test";

/** 全是假的：不往“服务”里放东西。 */
async function start(settings: Record<string, unknown> = {}) {
  const did: string[] = [];
  const items = [{ id: "newtxt", name: "新建文本文件", on: false }, { id: "name", name: "复制文件名", on: false }, { id: "phone", name: "传到手机", on: false }];
  const handlers = {
    "tool.ready": null, "ui.set": null, "ui.toast": null, "ui.key": null, "settings.all": settings, "settings.apps": [],
    "settings.set": async ({ id, value }: any) => { settings[id] = value; await app.host.send("settings", { ...settings } as never); },
    "program.run": async ({ args }: any) => (did.push(args.slice(0, -1).join(" ") || args[0]), { code: 0, out: JSON.stringify(args[0] === "list" ? items : args[2] === "on"), err: "" }),
  };
  const app: any = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 680, height: 900, host: { handlers } } as never);
  await app.wait(80);
  return { app, did };
}

test("刚装好什么都不做；开了一项只放那一项", async () => {
  const { app, did } = await start();
  expect(did).toEqual([]);
  await app.host.send("run", { command: "items", input: null });
  await app.wait(80);
  await app.press("label:复制文件名");
  await app.wait(50);
  expect(did).toEqual(["list", "set name on"]);
  expect(app.shows("text:要先装“扫码快传”")).toBe(true);
});
test("换了应用就把菜单改对", async () => {
  const { app, did } = await start();
  await app.host.send("settings", { apps: ["com.apple.TextEdit"] } as never);
  await app.wait(50);
  expect(did).toEqual(["list"]);
});
