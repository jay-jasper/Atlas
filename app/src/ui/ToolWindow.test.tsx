import { expect, open, test } from "nsh/test";

const stage = async (shape: string, modifiers = 0) => {
  const app = await open("./ToolWindow.stage.tsx", {
    storage: { shape }, clock: {}, host: { handlers: {} }, platform: "macos", locale: "zh-CN", width: 900, height: 700,
    modules: { "atlas-native": {
      "Shell.typingAt": async () => ({ kind: "caret", x: 300, y: 100, width: 0, height: 20 }), "Shell.pointer": { x: 10, y: 10 }, "Shell.modifiers": modifiers,
      "Shell.releaseKeyboard": null, "Shell.useKeyboard": null,
    } },
  });
  const log = () => app.texts("id:log")[0]!.split("|").filter(Boolean);
  await app.host.send("hotkey", null);
  await app.waitFor("id:log");
  return { app, log, tool: (name: string, data: unknown) => app.host.send("tool", { tool: "clips", name, data }) };
};

test("快捷键直接打开自己的窗口，并告诉工具多大、预览在哪边；再按一次收起", async () => {
  const { app, log } = await stage("caret");
  await app.waitFor("id:tool-search");
  const sent = log().filter((line) => line.startsWith("窗口 ")).map((line) => JSON.parse(line.slice(3)) as Record<string, unknown>);
  expect(sent.at(-1)).toEqual({ shape: "caret", preview: "right", width: 350, height: 400, top: 44, end: 12 });
  expect(log().some((line) => line.startsWith("run "))).toBe(true);
  await app.host.send("clear", null);
  await app.host.send("hotkey", null);
  expect(app.count("id:tool-search")).toBe(0);
  expect(log().some((line) => line.startsWith("run "))).toBe(false);
});

test("选了搜索面板，就不开自己的窗口", async () => {
  const { app, log } = await stage("panel");
  expect(log()[0]).toBe("在面板里打开");
  expect(app.count("id:tool-search")).toBe(0);
});

test("按着修饰键再按一次，是往下选一条，不是收起", async () => {
  const { app, log } = await stage("caret", 1179648);
  await app.host.send("hotkey", null);
  await app.host.send("hotkey", null);
  expect(log().filter((line) => line === 'key {"key":"down"}').length).toBe(2);
  await app.waitFor("id:tool-search");
});

test("打字、方向键、动作都转给工具；Esc 先清空文字再收起", async () => {
  const { app, log, tool } = await stage("bottom");
  await app.waitFor("id:tool-search");
  await tool("set", { actions: [{ title: "只复制", shortcut: "mod+enter" }] });
  await app.host.send("clear", null);
  await app.type("id:tool-search", "ab");
  for (const key of ["right", "enter", "mod+3", "mod+enter"]) await app.keyboard.press(key);
  expect(log().slice(-5)).toEqual(['query {"text":"ab"}', 'key {"key":"right"}', 'key {"key":"enter"}', 'key {"key":"mod+3"}', 'act {"title":"只复制"}']);
  await app.keyboard.press("mod+k");
  expect(app.shows("工具详情")).toBe(true);
  await app.keyboard.press("escape");
  await app.keyboard.press("escape");
  expect(app.value("id:tool-search")).toBe("");
  await app.keyboard.press("escape");
  expect(app.count("id:tool-search")).toBe(0);
});

test("⌘W 一次就收起", async () => {
  const { app } = await stage("bottom");
  await app.type("id:tool-search", "ab");
  await app.keyboard.press("mod+w");
  expect(app.count("id:tool-search")).toBe(0);
});

test("侧边的能一直开着：做完了不收起，快捷键才收起；别的样式做完就收起", async () => {
  const { app, tool } = await stage("side");
  await app.press("role:switch[保持打开]");
  await tool("close", null);
  expect(app.count("id:tool-search")).toBe(1);
  await app.press("role:switch[保持打开]");
  await tool("close", null);
  expect(app.count("id:tool-search")).toBe(0);
});
