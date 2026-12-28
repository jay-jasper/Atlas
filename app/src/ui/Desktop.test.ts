import { expect, test } from "nsh/test";
import { keepInside } from "./Desktop";

test("桌面卡片：屏幕还在就不动，拔掉了就挪回主屏", () => {
  const main = { origin: { x: 0, y: 25 }, size: { width: 1440, height: 875 } };
  const side = { origin: { x: 1440, y: 0 }, size: { width: 1920, height: 1080 } };
  const size = { width: 380, height: 230 };
  expect(keepInside({ x: 2000, y: 100 }, size, [main, side])).toEqual({ x: 2000, y: 100 });
  expect(keepInside({ x: 2000, y: 1000 }, size, [main])).toEqual({ x: 1060, y: 670 });
  expect(keepInside({ x: 10, y: 0 }, size, [main])).toEqual({ x: 10, y: 25 });
});
