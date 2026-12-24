import { Shell } from "atlas-native";
import type { Bounds } from "nsh";
import { displays } from "nsh/desktop";

/** 鼠标指针所在屏幕的可用区域。 */
export function activeArea(): Bounds | undefined {
  const all = displays();
  const primary = all[0];
  if (!primary) return undefined;
  const pointer = Shell.pointer();
  // 系统给的坐标从主屏左下角往上数，窗口用的从左上角往下数。
  const x = pointer.x;
  const y = primary.bounds.size.height - pointer.y;
  const inside = ({ origin, size }: Bounds) =>
    x >= origin.x && x < origin.x + size.width && y >= origin.y && y < origin.y + size.height;
  return (all.find((d) => inside(d.bounds)) ?? primary).visibleBounds;
}
