import { expect, open, test } from "nsh/test";

const stage = () => open("./Settings.stage.tsx", { platform: "macos", locale: "zh-CN", width: 820, height: 640, modules: { "atlas-native": { "Tools.syncStatus": null, "Tools.list": [] } } });

test("换主题会记住；设置窗口一直跟系统，不跟主题", async () => {
  const app = await stage();
  await app.press("role:tab[外观]");
  expect(app.count("role:radio")).toBe(21); // 三种首页风格，18 套颜色
  await app.press("label:金属彩箔");
  expect(app.shows("金属彩箔，正在用")).toBe(true);
  expect(app.storage().theme).toBe("foil");
  expect(app.spanStyle("text:通用")?.color).toBe("#1d1d1fff");
});

test("换首页风格会记住", async () => {
  const app = await stage();
  await app.press("role:tab[外观]");
  expect(app.shows("控制台，正在用")).toBe(true);
  await app.press("role:radio[列表]");
  expect(app.shows("列表，正在用")).toBe(true);
  expect(JSON.parse(app.storage().home!).style).toBe("list");
});

test("换语言马上生效", async () => {
  const app = await stage();
  await app.nativeEvent("id:choice", "change", { value: "en" });
  expect(app.shows("Open at login")).toBe(true);
  expect(app.storage().language).toBe("en");
  await app.nativeEvent("id:choice", "change", { value: "system" });
  expect(app.shows("登录时启动")).toBe(true);
});

test("同步文件夹：密码不对时说清楚，对了显示上次同步", async () => {
  let now: unknown = { folder: "/云盘", last: null, error: "sync:password" };
  const app = await open("./Settings.stage.tsx", {
    platform: "macos", locale: "zh-CN", width: 820, height: 640,
    modules: { "atlas-native": {
      "Tools.list": [], "Tools.syncUsed": true, "Tools.syncStatus": async () => now,
      "Tools.syncStart": async (folder: string, password: string) => {
        if (!password.endsWith("对的")) throw new Error("sync:password");
        now = { folder, last: Date.now(), error: null };
        return null;
      },
    } },
  });
  await app.waitFor("role:button[输入密码]");
  await app.press("role:button[输入密码]");
  await app.waitFor("text:输入这个文件夹的同步密码");
  await app.type("label:同步密码", "错的");
  await app.press("role:button[开始同步]");
  await app.waitFor("role:button[换成这个密码]");
  await app.type("label:同步密码", "对的");
  await app.press("role:button[开始同步]");
  await app.waitFor("role:button[停止同步]");
  expect(app.shows("/云盘\n上次同步：刚刚")).toBe(true);
});
