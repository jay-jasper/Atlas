import { expect, open, test } from "nsh/test";

const stage = () => open("./Settings.stage.tsx", { platform: "macos", locale: "zh-CN", width: 820, height: 640, modules: { "atlas-native": { "Tools.syncStatus": null, "Tools.list": [] } } });

test("换主题会记住，固定深色的主题让窗口也变深", async () => {
  const app = await stage();
  await app.press("role:tab[主题]");
  expect(app.count("role:radio")).toBe(17);
  await app.press("label:金属彩箔");
  expect(app.shows("金属彩箔，正在用")).toBe(true);
  expect(app.storage().theme).toBe("foil");
  expect(app.spanStyle("text:通用")?.color).toBe("#f2f2f3ff");
});

test("换语言马上生效", async () => {
  const app = await stage();
  await app.press("role:radio[English]");
  expect(app.shows("Open at login")).toBe(true);
  expect(app.storage().language).toBe("en");
  await app.press("role:radio[Same as system]");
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
  await app.waitFor("text:输入密码");
  await app.press("text:输入密码");
  await app.waitFor("text:输入这个文件夹的同步密码");
  await app.type("label:同步密码", "错的");
  await app.press("text:开始同步");
  await app.waitFor("text:换成这个密码");
  await app.type("label:同步密码", "对的");
  await app.press("text:开始同步");
  await app.waitFor("text:停止同步");
  expect(app.shows("/云盘\n上次同步：刚刚")).toBe(true);
});
