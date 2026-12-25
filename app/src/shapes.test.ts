import { expect, test } from "nsh/test";
import { type Near, placed } from "./shapes";

const screen = { origin: { x: 0, y: 0 }, size: { width: 1440, height: 900 } };
const area = { origin: { x: 0, y: 34 }, size: { width: 1440, height: 800 } };
const caret = (x: number, y: number): Near => ({ kind: "caret", origin: { x, y }, size: { width: 0, height: 20 } });
/** 主体在屏幕上的左上角。 */
const at = ({ window, main }: ReturnType<typeof placed>) => [window.origin.x + main.origin.x, window.origin.y + main.origin.y];

test("小窗在光标下面，下面放不下就在上面，都不挡住那一行", () => {
  const below = placed("caret", area, screen, caret(300, 200));
  expect(at(below)).toEqual([300, 228]);
  expect(below.preview).toBe("right");
  expect(at(placed("caret", area, screen, caret(300, 700)))).toEqual([300, 292]);
});

test("右边放不下预览就放左边，小窗自己不出屏幕", () => {
  const near = placed("caret", area, screen, caret(900, 200));
  expect(at(near)).toEqual([900, 228]);
  expect(near.preview).toBe("left");
  expect(at(placed("caret", area, screen, caret(1430, 200)))).toEqual([1080, 228]);
  expect(at(placed("caret", area, screen, caret(-500, 200)))[0]).toBe(10);
});

test("不知道光标在哪，就在窗口中间；窗口也不知道，就在屏幕中间", () => {
  expect(at(placed("caret", area, screen, { kind: "window", origin: { x: 100, y: 100 }, size: { width: 750, height: 600 } }))).toEqual([300, 200]);
  expect(at(placed("caret", area, screen, null))).toEqual([545, 234]);
});

test("底边的贴着屏幕最下面，侧边的不压菜单栏和程序坞；第二块屏幕也一样", () => {
  const bottom = placed("bottom", area, screen, null);
  expect(at(bottom)).toEqual([10, 658]);
  expect(bottom.main.size).toEqual({ width: 1420, height: 232 });
  const side = placed("side", area, screen, null);
  expect(at(side)).toEqual([1110, 44]);
  expect(side.main.size).toEqual({ width: 320, height: 780 });
  const second = { origin: { x: -1000, y: -500 }, size: { width: 1000, height: 800 } };
  expect(at(placed("side", second, second, null))).toEqual([-330, -490]);
  expect(at(placed("bottom", second, second, null))).toEqual([-990, 58]);
});
