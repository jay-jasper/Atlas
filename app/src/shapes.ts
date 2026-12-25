// 工具自己的窗口有哪几种样子，各放在屏幕哪里。
import type { Bounds } from "nsh";
import type { KnownCommand } from "./tools";

/** 光标旁的小窗、屏幕底边的横条、屏幕侧边的竖条。 */
export const SHAPES = ["caret", "bottom", "side"] as const;
export type Shape = (typeof SHAPES)[number];

/** 用户给这条命令选了哪种；`null` 是在搜索面板里。 */
export function shapeOf(command: KnownCommand): Shape | null {
  const value = command.window && command.tool.settings?.find((s) => s.id === command.window)?.value;
  return SHAPES.find((shape) => shape === value) ?? null;
}

/** 用户正在打字的地方，或者他正在用的窗口。 */
export interface Near extends Bounds {
  kind: "caret" | "window";
}

export interface Placed {
  /** 整个窗口，包括给预览留的地方。 */
  window: Bounds;
  /** 主体，从窗口左上角算起。 */
  main: Bounds;
  preview: "left" | "right" | "above";
}

const CARET = { width: 350, height: 400 };
const SIDE = 320;
const BOTTOM = 232;
const PREVIEW = { width: 320, height: 400 };
const GAP = 8;
const EDGE = 10;
const clamp = (n: number, min: number, max: number) => Math.max(Math.min(n, max), min);

/** `area` 是屏幕上不算菜单栏和程序坞的部分，`screen` 是整块屏幕。 */
export function placed(shape: Shape, area: Bounds, screen: Bounds, near: Near | null): Placed {
  const [left, top] = [area.origin.x + EDGE, area.origin.y + EDGE];
  const [right, bottom] = [area.origin.x + area.size.width - EDGE, area.origin.y + area.size.height - EDGE];
  if (shape === "bottom") {
    // 盖在程序坞上面，贴着屏幕最下边
    const width = right - left;
    const end = screen.origin.y + screen.size.height - EDGE;
    const above = PREVIEW.height + GAP;
    return {
      window: { origin: { x: left, y: end - BOTTOM - above }, size: { width, height: BOTTOM + above } },
      main: { origin: { x: 0, y: above }, size: { width, height: BOTTOM } }, preview: "above",
    };
  }
  const beside = PREVIEW.width + GAP;
  if (shape === "side") {
    return {
      window: { origin: { x: right - SIDE - beside, y: top }, size: { width: SIDE + beside, height: bottom - top } },
      main: { origin: { x: beside, y: 0 }, size: { width: SIDE, height: bottom - top } }, preview: "left",
    };
  }
  const { origin, size } = near ?? { ...area, kind: "window" };
  let { x, y } = { x: origin.x + (size.width - CARET.width) / 2, y: origin.y + (size.height - CARET.height) / 2 };
  if (near?.kind === "caret") {
    x = origin.x + size.width;
    // 放在这一行下面；放不下就放上面，不挡住正在打的字
    y = origin.y + size.height + GAP;
    if (y + CARET.height > bottom) y = origin.y - GAP - CARET.height;
  }
  x = clamp(x, left, right - CARET.width);
  y = clamp(y, top, bottom - CARET.height);
  const onRight = x + CARET.width + beside <= right || x - beside < left;
  return {
    window: { origin: { x: onRight ? x : x - beside, y }, size: { width: CARET.width + beside, height: CARET.height } },
    main: { origin: { x: onRight ? 0 : beside, y: 0 }, size: CARET }, preview: onRight ? "right" : "left",
  };
}
