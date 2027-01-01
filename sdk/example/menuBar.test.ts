import { expect, test } from "nsh/test";
import { placeBy } from "../src/menuBar";

// 一块 1440×900 的屏，能用的地方去掉菜单栏或任务栏
const spot = (x: number, y: number, screen = { x: 0, y: 0, width: 1440, height: 900 }) => ({ icon: { x, y, width: 24, height: 24 }, screen });
test("图标的小窗在图标旁边，不盖住它，也不出屏", () => {
  // Mac 的菜单栏、Windows 放在上面的任务栏：往下开
  expect(placeBy(spot(700, 0, { x: 0, y: 24, width: 1440, height: 876 }), 300, 400)).toEqual({ x: 562, y: 30 });
  // 任务栏在下面：往上开，靠右的往左让
  expect(placeBy(spot(1400, 868, { x: 0, y: 0, width: 1440, height: 860 }), 300, 400)).toEqual({ x: 1132, y: 452 });
  // 任务栏在左边、右边：开在旁边
  expect(placeBy(spot(10, 800, { x: 48, y: 0, width: 1392, height: 900 }), 300, 400)).toEqual({ x: 56, y: 492 });
  expect(placeBy(spot(1410, 400, { x: 0, y: 0, width: 1392, height: 900 }), 300, 400)).toEqual({ x: 1084, y: 212 });
});
test("比屏还高的，从屏的最上面开始", () => {
  expect(placeBy(spot(700, 868, { x: 0, y: 0, width: 1440, height: 860 }), 300, 1200).y).toBe(8);
  expect(placeBy(spot(700, 0, { x: 0, y: 24, width: 1440, height: 876 }), 300, 1200).y).toBe(24);
});
