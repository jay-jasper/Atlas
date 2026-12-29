import { Shell } from "atlas-native";
import type { Bounds, Point } from "nsh";
import { type Display, displays, Window } from "nsh/desktop";
import { pref } from "../prefs";

/** 从第 `screen` 块屏的左上角算的点，换成窗口用的坐标。`-1` 是已经换好了。 */
export function onScreen({ x, y, screen }: Point & { screen: number }): Point {
  const origin = displays()[screen]?.bounds.origin;
  return { x: x + (origin?.x ?? 0), y: y + (origin?.y ?? 0) };
}

/** 一个点在哪块屏幕上；不写就看鼠标指针。 */
export function displayAt(point?: Point): Display | undefined {
  const all = displays();
  const primary = all[0];
  if (!primary) return undefined;
  if (!point) {
    const pointer = Shell.pointer();
    // Mac 给的坐标从主屏左下角往上数，窗口用的从左上角往下数。
    point = pointer.screen < 0 ? { x: pointer.x, y: primary.bounds.size.height - pointer.y } : onScreen(pointer);
  }
  const { x, y } = point;
  const inside = ({ origin, size }: Bounds) =>
    x >= origin.x && x < origin.x + size.width && y >= origin.y && y < origin.y + size.height;
  return all.find((d) => inside(d.bounds)) ?? primary;
}

/** 鼠标指针所在屏幕的可用区域。 */
export const activeArea = (): Bounds | undefined => displayAt()?.visibleBounds;

/** 用户要在哪块屏幕上打开：鼠标所在的、正在打字的，或者总是主屏。 */
export function homeArea(): Bounds | undefined {
  const wanted = pref("screen");
  const at = wanted === "window" ? Shell.typingScreen() : wanted === "primary" ? 0 : -1;
  return displays()[at]?.visibleBounds ?? activeArea();
}

/** 面板左上角放哪。`spot` 是用户拖到的地方，按占屏幕的几分之几记，换块屏幕也对得上；整个面板都留在屏幕里。 */
export function panelOrigin(area: Bounds, width: number, spot: { x: number; y: number } | null, height = 88): Point {
  const x = area.origin.x + area.size.width * (spot?.x ?? 0.5) - width / 2;
  const y = area.origin.y + area.size.height * (spot?.y ?? 0.15);
  return { x: Math.max(area.origin.x, Math.min(x, area.origin.x + area.size.width - width)), y: Math.max(area.origin.y, Math.min(y, area.origin.y + area.size.height - height)) };
}
/** 上面那个反过来：拖完以后算出占几分之几。 */
export function spotOf(area: Bounds, width: number, at: Point): { x: number; y: number } {
  const part = (n: number) => Math.round(Math.max(0, Math.min(1, n)) * 1000) / 1000;
  return { x: part((at.x + width / 2 - area.origin.x) / area.size.width), y: part((at.y - area.origin.y) / area.size.height) };
}

/**
 * 小窗放在屏幕中间偏上，`size` 是估计的大小，内容变长时往下长。
 * 不用 NSH 的 `"center"`：它照藏着的搜索面板在哪块屏算，会跑到用户没在看的那块。
 */
export function middleOf(area: Bounds, size: { width: number; height: number }): Point {
  const room = (all: number, own: number, part: number) => Math.round(Math.max(0, all - own) * part);
  return { x: area.origin.x + room(area.size.width, size.width, 0.5), y: area.origin.y + room(area.size.height, size.height, 0.36) };
}

/** 新开的窗口放哪：主界面正用着，就在它那块屏；不然跟搜索面板一样，看用户选的。 */
export function opensAt(size: { width: number; height: number }): Point {
  const main = Window.get("atlas")?.state();
  const area = main?.visible && !main.minimized && (main.focused || Shell.inFront())
    ? displayAt({ x: main.bounds.origin.x + main.bounds.size.width / 2, y: main.bounds.origin.y + main.bounds.size.height / 2 })?.visibleBounds
    : homeArea();
  return area ? middleOf(area, size) : { x: 0, y: 0 };
}

/** 贴着一个窗口放：先放下面，放不下就右边、左边，都不行就压在它的下半截上。 */
export function besides(beside: Bounds, size: { width: number; height: number }, area: Bounds, gap = 12): Point {
  const right = area.origin.x + area.size.width;
  const bottom = area.origin.y + area.size.height;
  const within = (at: number, from: number, to: number) => Math.max(from, Math.min(at, to));
  const x = within(beside.origin.x + (beside.size.width - size.width) / 2, area.origin.x, right - size.width);
  const y = within(beside.origin.y + (beside.size.height - size.height) / 2, area.origin.y, bottom - size.height);
  const below = beside.origin.y + beside.size.height + gap;
  if (below + size.height <= bottom) return { x, y: below };
  const after = beside.origin.x + beside.size.width + gap;
  if (after + size.width <= right) return { x: after, y };
  const before = beside.origin.x - gap - size.width;
  if (before >= area.origin.x) return { x: before, y };
  return { x, y: bottom - size.height - gap };
}
