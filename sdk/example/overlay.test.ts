import { expect, test } from "nsh/test";
import type { Display } from "nsh/desktop";
import { boundsOf } from "../src/overlay";

const box = (x: number, y: number, width: number, height: number) => ({ origin: { x, y }, size: { width, height } });
/** 副屏在左上方，菜单栏 30 高，程序坞 70 高，中间有刘海。 */
const screen = { bounds: box(-1000, -200, 1000, 800), visibleBounds: box(-1000, -170, 1000, 700), cutouts: [box(-600, -200, 200, 30)] } as unknown as Display;
const size = { width: 300, height: 100 };
const put = (at: Parameters<typeof boundsOf>[0], spot?: Parameters<typeof boundsOf>[4]) => { const { x, y } = boundsOf(at, screen, size, 12, spot); return [x, y]; };

test("悬浮窗摆在说好的地方，不出屏幕", () => {
  expect(put("top")).toEqual([-650, -158]);
  expect(put("bottom")).toEqual([-650, 418]);
  expect(put("center")).toEqual([-650, 130]);
  // 刘海盖在菜单栏上，对着刘海正中
  expect(put("notch")).toEqual([-650, -200]);
  expect(boundsOf("cover", screen, size, 12)).toEqual({ x: -1000, y: -200, width: 1000, height: 800 });
});

test("光标下面放不下就放上面，靠边时往里收", () => {
  const caret = (x: number, y: number) => ({ kind: "caret", x, y, width: 2, height: 20 }) as const;
  expect(put("caret", caret(-900, 0))).toEqual([-900, 32]);
  expect(put("caret", caret(-900, 480))).toEqual([-900, 368]);
  expect(put("caret", caret(-10, 0))).toEqual([-300, 32]);
  // 取不到光标，放窗口里靠下
  expect(put("caret", { kind: "window", x: -900, y: 0, width: 500, height: 400 })).toEqual([-800, 260]);
});
