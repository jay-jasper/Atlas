import { expect, open, test } from "nsh/test";
import { tilde } from "./data";
import { onWindows, spotsOnWindows, sweepOnWindows, watchedOnWindows } from "./windows";

/** 一个字也不许少；要管理员的只写去哪清，位置不许写死哪个盘。 */
test("Windows 的单子：每一项都写全了，编号不重复，没有 Mac 的位置", () => {
  const all = [...spotsOnWindows(), ...onWindows().map((one) => ({ ...one, how: one.of, paths: ["~/x"] }))];
  expect(new Set(all.map((one) => one.id)).size).toBe(all.length);
  expect(all.filter((one) => !one.name || !one.what || !one.how || !one.paths.length).map((one) => one.id)).toEqual([]);
  const paths = [...all.flatMap((one) => one.paths), ...watchedOnWindows().flatMap((one) => one.paths), ...sweepOnWindows.map((one) => one.inside)];
  expect(paths.filter((path) => !/^(~$|~\/|\/)/.test(path) || path.includes("Library") || path.includes("\\"))).toEqual([]);
  expect([tilde("C:\\Users\\li\\AppData\\Local"), tilde("/Users/li/x"), tilde("C:\\Windows")]).toEqual(["~\\AppData\\Local", "~/x", "C:\\Windows"]);
});
test("Windows 上打开：用那边的单子和叫法，临时文件不替用户勾", async () => {
  const asked: any[] = [];
  const handlers = {
    "tool.ready": null, "ui.set": null, "ui.window": null, "ui.key": null, "ui.toast": null, "settings.all": {}, "commands.hotkeyList": [],
    "caches.look": async () => ({ some: [{ id: "temp", size: 5e9, missed: 0, first: "C:\\x" }, { id: "shaders", size: 1e9, missed: 0, first: "C:\\y" }], steps: 21 }),
    "files.weigh": async (data: any) => { asked.push(data); return { some: [], steps: 5 }; },
    "db.run": async (steps: any[]) => steps.map(() => []),
  };
  const app = await open("./App.tsx", { platform: "windows", locale: "zh-CN", width: 940, height: 680, host: { handlers } } as never);
  await app.wait(50);
  await app.host.send("run", { command: "desk", input: null } as never);
  await app.wait(300);
  await app.waitFor("能腾出 1 GB");
  await app.waitFor("显卡的着色器缓存");
  await app.waitFor("占地方的都是什么");
  await app.waitFor("移到回收站");
  expect(asked[0].places.map((one: any) => one.id)).toEqual(["backup", "docker", "wechat", "sessions", "models"]);
  expect(app.shows("系统数据里有什么")).toBe(false);
});
