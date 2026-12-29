import { expect, open, test } from "nsh/test";
import { newlyWaiting } from "./Glow";

test("只有刚开始等的才亮，一直在等的不重复亮", () => {
  const all = [{ tool: "a", id: "1", waiting: true }, { tool: "a", id: "2" }, { tool: "b", id: "1", waiting: true }];
  expect(newlyWaiting(new Set(), all)).toEqual(["a/1", "b/1"]);
  expect(newlyWaiting(new Set(["a/1"]), all)).toEqual(["b/1"]);
  expect(newlyWaiting(new Set(["a/1", "b/1"]), all)).toEqual([]);
});

// 要了没给的窗口能力，打开时会把整个界面弄崩
test("亮得起来，而且说了让鼠标穿过去", async () => {
  const through: string[] = [];
  const app = await open("./Glow.stage.tsx", { platform: "macos", locale: "zh-CN", modules: { "atlas-native": { "Shell.pointer": { x: 10, y: 10, screen: -1 }, "Shell.clickThrough": (title: string) => through.push(title) } } });
  await app.press("亮");
  await app.wait(100);
  expect(through).toEqual(["glow"]);
});
