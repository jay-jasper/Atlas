import { expect, open, test } from "nsh/test";

const tool = (id: string, name: string, permission: string) => ({
  id, name, summary: `${name}的说明`, category: "desktop", enabled: true, background: true, folder: `/t/${id}`, commands: [],
  permissions: [{ name: permission, why: "用途", sensitive: true, decision: null }, { name: "clipboard.write", why: "复制", sensitive: false, decision: "allowed" }],
});
function stage(storage: Record<string, string> = {}) {
  const all = [tool("clips", "剪贴板历史", "clipboard.read"), tool("windows", "窗口管理", "windows.control")];
  return open("./Welcome.stage.tsx", {
    storage, platform: "macos", locale: "zh-CN", width: 800, height: 700, host: { handlers: {} },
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

test("试快捷键，挑工具，选权限；选完才开始运行", async () => {
  const app = await stage();
  await app.waitFor("text:按一下 ⌥Space");
  await app.press("label:按了快捷键");
  await app.waitFor("role:button[装上这 2 个]");
  await app.press("label:窗口管理");
  await app.press("role:button[装上这 1 个]");
  expect(app.shows("剪贴板历史")).toBe(true);
  expect(app.shows("窗口管理")).toBe(false);
  // 两个都不预选
  expect(app.count("role:radio")).toBe(2);
  expect(app.count("role:radio[checked]")).toBe(0);
  expect(app.texts("id:log")).toEqual([""]);
  await app.press("role:radio[允许]");
  await app.press("role:button[继续]");
  expect(app.shows("走完了")).toBe(true);
  expect(app.texts("id:log")).toEqual(["clips<start|clips<ping"]);
  expect(app.storage().welcomed).toBe("yes");
});

test("每一步都能跳过；走过的不再出现", async () => {
  const app = await stage();
  await app.waitFor("role:button[先跳过]");
  await app.press("role:button[先跳过]");
  await app.press("role:button[先不装]");
  expect(app.shows("走完了")).toBe(true);
  const again = await stage({ welcomed: "yes" });
  expect(again.shows("走完了")).toBe(true);
});
