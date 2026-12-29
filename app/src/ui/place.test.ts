import { expect, test } from "nsh/test";
import { besides, middleOf } from "./place";

const area = { origin: { x: 0, y: 30 }, size: { width: 1600, height: 970 } };
const at = (x: number, y: number, width: number, height: number) => besides({ origin: { x, y }, size: { width, height } }, { width: 560, height: 240 }, area);

test("引导卡片贴着系统设置：先下面，再右边、左边，都放不下就压在下半截", () => {
  expect(at(400, 100, 720, 600)).toEqual({ x: 480, y: 712 });
  expect(at(100, 100, 720, 800)).toEqual({ x: 832, y: 380 });
  expect(at(800, 100, 720, 800)).toEqual({ x: 228, y: 380 });
  expect(at(440, 100, 720, 800)).toEqual({ x: 520, y: 748 });
});

test("小窗在给的那块屏中间偏上；比屏幕还高时顶着上边", () => {
  const second = { origin: { x: -1920, y: 200 }, size: { width: 1920, height: 1000 } };
  expect(middleOf(second, { width: 440, height: 300 })).toEqual({ x: -1180, y: 452 });
  expect(middleOf(second, { width: 440, height: 2000 })).toEqual({ x: -1180, y: 200 });
});
