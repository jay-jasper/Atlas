import { expect, open, test } from "nsh/test";

const windows = {
  id: "atlas.windows", name: "窗口管理", summary: "", category: "desktop", enabled: true, background: true, folder: "/t/w", commands: [],
  permissions: [{ name: "windows.control", why: "把窗口放到一边", sensitive: true, decision: "allowed" }],
};
async function stage(access: string, drop: boolean) {
  const now = { asked: 0 };
  const app = await open("./Guide.stage.tsx", {
    platform: "macos", locale: "zh-CN", width: 600, height: 600, host: { handlers: {} },
    modules: { "atlas-native": {
      "Tools.list": [windows], "Search.setCommands": null,
      "Shell.accessibility": access, "Shell.takesDrop": drop, "Shell.settingsWindow": null,
      "Shell.askAccessibility": async () => void now.asked++,
    } },
  });
  return { app, now };
}

test("先说谁要用；打开系统设置后画出点哪三处", async () => {
  const { app, now } = await stage("none", false);
  expect(app.shows("把窗口放到一边")).toBe(true);
  await app.press("role:button[打开系统设置]");
  expect(now.asked).toBe(1);
  expect(app.shows("点列表下方的加号")).toBe(true);
  // 这版系统不收拖进去的图标，就不给
  expect(app.shows("将 Atlas 拖到系统设置的列表中")).toBe(false);
});

test("允许了就说可以用了，自己收起来", async () => {
  const { app } = await stage("all", false);
  expect(app.shows("已可以使用")).toBe(true);
  await app.waitFor("text:关了", { timeout: 5000 });
});

test("收拖动的系统给图标；只允许了一部分时说明先删再加", async () => {
  const old = await stage("none", true);
  await old.app.press("role:button[打开系统设置]");
  expect(old.app.shows("将 Atlas 拖到系统设置的列表中")).toBe(true);
  const { app } = await stage("some", false);
  await app.press("role:button[打开系统设置]");
  expect(app.shows("选中 Atlas，点减号移除")).toBe(true);
});
