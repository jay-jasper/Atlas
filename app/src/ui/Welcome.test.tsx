import { expect, open, test } from "nsh/test";

const tool = (id: string, name: string, permission: string) => ({
  id, name, summary: `${name}的说明`, category: "desktop", enabled: true, background: true, folder: `/t/${id}`, commands: [{ id: "go", title: `用${name}`, keywords: [], suggested: id.endsWith("windows") ? "ctrl+alt+w" : null }],
  permissions: [{ name: permission, why: "用途", sensitive: true, decision: null }, { name: "clipboard.write", why: "复制", sensitive: false, decision: "allowed" }],
});
/** 装了哪些、设了哪些键。 */
const installed: string[] = [];
const keys: string[][] = [];
function stage(storage: Record<string, string> = {}, more: ReturnType<typeof tool>[] = []) {
  const all = [...more, tool("atlas.clipboard", "剪贴板历史", "clipboard.read"), tool("atlas.windows", "窗口管理", "windows.control"), tool("atlas.rss", "RSS", "clipboard.read")];
  return open("./Welcome.stage.tsx", {
    storage, platform: "macos", locale: "zh-CN", width: 900, height: 700, host: { handlers: {} },
    modules: { "atlas-native": {
      "Tools.list": all, "Tools.market": { time: 1, tools: [] }, "Tools.setHotkey": (...one: string[]) => void keys.push(one), "Search.setOffers": null,
      "Tools.official": all.map((t) => t.folder),
      "Tools.inspect": async (folder: string) => all.find((t) => t.folder === folder)!,
      "Tools.install": async (folder: string) => {
        const { id } = all.find((t) => t.folder === folder)!;
        installed.push(id);
        return id;
      },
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
  await app.waitFor("text:按 ⌥Space");
  await app.press("label:按了快捷键");
  // 只有随应用来的，凑得成一组，直接看这一组；一个都不替用户勾，要用到什么先写着
  await app.waitFor("role:switch[剪贴板历史]");
  expect(app.count("role:switch[checked]")).toBe(0);
  expect(app.shows("role:button[安装 2 个工具]")).toBe(false);
  expect(app.shows("剪贴板历史的说明\n所需权限：读取剪贴板、写入剪贴板")).toBe(true);
  expect(app.shows("窗口管理的说明\n所需权限：移动其他应用的窗口，需要时在后台打开应用、写入剪贴板\n将启用快捷键：⌃⌥W 用窗口管理")).toBe(true);
  await app.press("role:button[全选]");
  expect(app.shows("role:button[安装 2 个工具]")).toBe(true);
  await app.press("role:switch[窗口管理]");
  await app.press("role:button[安装 1 个工具]");
  await app.waitFor("text:所需权限");
  expect(app.shows("剪贴板历史")).toBe(true);
  expect(app.shows("窗口管理")).toBe(false);
  // 两个都不预选
  expect(app.count("role:radio")).toBe(2);
  expect(app.count("role:radio[checked]")).toBe(0);
  expect(app.texts("id:log")).toEqual([""]);
  await app.press("role:radio[允许]");
  await app.press("role:button[继续]");
  expect(app.texts("id:log")).toEqual(["atlas.clipboard<start|atlas.clipboard<ping"]);
  expect(app.count("label:已完成")).toBe(0);
  await app.press("role:button[打开搜索框]");
  expect(app.count("label:已完成")).toBe(1);
  await app.press("role:button[完成]");
  expect(app.shows("走完了")).toBe(true);
  expect(app.storage().welcomed).toBe("yes");
});

test("每一步都能跳过；走过的不再出现", async () => {
  const app = await stage();
  await app.waitFor("role:button[开始]");
  await app.press("role:button[开始]");
  await app.press("role:button[继续]");
  await app.press("role:button[跳过]");
  await app.waitFor("role:button[暂不安装]");
  await app.press("role:button[暂不安装]");
  expect(app.shows("动手试试")).toBe(true);
  await app.press("role:button[关闭教程]");
  expect(app.shows("走完了")).toBe(true);
  const again = await stage({ welcomed: "yes" });
  expect(again.shows("走完了")).toBe(true);
});

test("有好几组时先挑用途；几组里挑的一起装，退回来还记得", async () => {
  installed.length = keys.length = 0;
  const app = await stage({}, [tool("atlas.json", "JSON", "clipboard.read"), tool("atlas.ports", "端口", "program")]);
  await app.waitFor("role:button[开始]");
  await app.press("role:button[开始]");
  await app.press("role:button[继续]");
  await app.press("role:button[跳过]");
  await app.waitFor("text:你想用 Atlas 做什么？");
  await app.press("role:button[写代码]");
  await app.press("role:switch[端口]");
  await app.press("role:button[上一步]");
  expect(app.shows("已选择 1 个")).toBe(true);
  await app.press("role:button[常用工具]");
  await app.press("role:switch[窗口管理]");
  await app.press("role:button[安装 2 个工具]");
  await app.waitFor("text:所需权限");
  expect(installed.sort()).toEqual(["atlas.ports", "atlas.windows"]);
  expect(keys).toEqual([["atlas.windows", "go", "ctrl+alt+w"]]);
});
