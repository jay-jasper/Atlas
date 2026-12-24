import { expect, open, test } from "nsh/test";
import { span } from "./Overlay";

const stage = () => open("./Overlay.stage.tsx", { platform: "macos", locale: "zh-CN", width: 640, height: 760, host: { handlers: {} }, modules: { "atlas-native": {} } });

test("两个角之间占哪些格", () => {
  expect(span({ x: 3, y: 2 }, { x: 1, y: 0 })).toEqual({ x: 1, y: 0, w: 3, h: 3 });
});

test("网格：刚打开什么都没选，方向键和 Shift 选一块", async () => {
  const app = await stage();
  expect(app.shows("id:chosen")).toBe(false);
  await app.keyboard.press("right"); // 第一下落在左上角
  await app.keyboard.press("right");
  await app.keyboard.press("shift+right");
  await app.keyboard.press("shift+down");
  await app.keyboard.press("enter");
  expect(JSON.parse(app.texts("id:log")[0]!)).toEqual([1 / 6, 0, 2 / 6, 2 / 4]);
});

test("补另一半：点一个就用它，点空处取消", async () => {
  const app = await stage();
  await app.press("label:备忘录，清单");
  expect(app.texts("id:log")).toEqual(["7"]);
});
