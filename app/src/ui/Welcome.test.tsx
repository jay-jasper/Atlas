import { expect, open, test } from "nsh/test";

const tool = (id: string, name: string, permission: string) => ({
  id, name, summary: `${name}的说明`, category: "desktop", enabled: true, background: true, folder: `/t/${id}`, commands: [],
  permissions: [{ name: permission, why: "用途", sensitive: true, decision: null }, { name: "clipboard.write", why: "复制", sensitive: false, decision: "allowed" }],
});
function stage(storage: Record<string, string> = {}) {
  const all = [tool("atlas.clipboard", "剪贴板历史", "clipboard.read"), tool("atlas.windows", "窗口管理", "windows.control"), tool("atlas.rss", "RSS", "clipboard.read")];
  return open("./Welcome.stage.tsx", {
    storage, platform: "macos", locale: "zh-CN", width: 900, height: 700, host: { handlers: {} },
    modules: { "atlas-native": {
      "Tools.list": all,
      "Tools.official": all.map((t) => t.folder),
      "Tools.inspect": async (folder: string) => all.find((t) => t.folder === folder)!,
      "Tools.install": async (folder: string) => all.find((t) => t.folder === folder)!.id,
      "Tools.grant": null,
      "Shell.accessibility": "all", "Search.setCommands": null,
    } },
  });
}

test("挑样子，试快捷键，挑工具，选权限；选完才开始运行，最后做到一件勾一件", async () => {
  const app = await stage();
  await app.waitFor("text:欢迎使用 Atlas");
  await app.press("role:button[开始]");
  expect(app.count("role:radio") > 1).toBe(true);
  await app.press("role:button[继续]");
  await app.waitFor("text:按一下 ⌥Space");
  await app.press("label:按了快捷键");
  await app.waitFor("role:button[装上这 2 个]");
  await app.press("label:窗口管理");
  await app.press("role:button[装上这 1 个]");
  await app.waitFor("text:它们要用到这些");
  expect(app.shows("剪贴板历史")).toBe(true);
  expect(app.shows("窗口管理")).toBe(false);
  // 两个都不预选
  expect(app.count("role:radio")).toBe(2);
  expect(app.count("role:radio[checked]")).toBe(0);
  expect(app.texts("id:log")).toEqual([""]);
  await app.press("role:radio[允许]");
  await app.press("role:button[继续]");
  expect(app.texts("id:log")).toEqual(["atlas.clipboard<start|atlas.clipboard<ping"]);
  expect(app.count("label:做到了")).toBe(0);
  await app.press("role:button[打开搜索框]");
  expect(app.count("label:做到了")).toBe(1);
  await app.press("role:button[完成]");
  expect(app.shows("走完了")).toBe(true);
  expect(app.storage().welcomed).toBe("yes");
});

test("每一步都能跳过；走过的不再出现", async () => {
  const app = await stage();
  await app.waitFor("role:button[开始]");
  await app.press("role:button[开始]");
  await app.press("role:button[继续]");
  await app.press("role:button[先跳过]");
  await app.waitFor("role:button[先不装]");
  await app.press("role:button[先不装]");
  expect(app.shows("动手试一遍")).toBe(true);
  await app.press("role:button[关掉教程]");
  expect(app.shows("走完了")).toBe(true);
  const again = await stage({ welcomed: "yes" });
  expect(again.shows("走完了")).toBe(true);
});
