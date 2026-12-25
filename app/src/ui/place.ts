import { Shell } from "atlas-native";
import type { Bounds, Point } from "nsh";
import { type Display, displays } from "nsh/desktop";

/** 一个点在哪块屏幕上；不写就看鼠标指针。 */
export function displayAt(point?: Point): Display | undefined {
  const all = displays();
  const primary = all[0];
  if (!primary) return undefined;
  if (!point) {
    const pointer = Shell.pointer();
    // 系统给的坐标从主屏左下角往上数，窗口用的从左上角往下数。
    point = { x: pointer.x, y: primary.bounds.size.height - pointer.y };
  }
  const { x, y } = point;
  const inside = ({ origin, size }: Bounds) =>
    x >= origin.x && x < origin.x + size.width && y >= origin.y && y < origin.y + size.height;
  return all.find((d) => inside(d.bounds)) ?? primary;
}

/** 鼠标指针所在屏幕的可用区域。 */
export const activeArea = (): Bounds | undefined => displayAt()?.visibleBounds;
