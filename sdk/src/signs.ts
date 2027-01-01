// Mac 的符号在 Windows 上用系统自带的图标字体画。对照表在 `signs.json`，托盘菜单（`win/bar_rules.rs`）用的也是它。
import all from "./signs.json";

/** Windows 11 自带前一种，Windows 10 自带后一种。 */
export const SIGNS = "Segoe Fluent Icons, Segoe MDL2 Assets";
const known: Record<string, string> = all;
/** 在 Windows 上写哪个字。`28.calendar`、`3.circle` 只写数字，`font` 空着。没有的是 `undefined`。 */
export function sign(name: string): { text: string; font?: string } | undefined {
  const number = /^(\d+)\.(?:calendar|circle|square)(?:\.fill)?$/.exec(name)?.[1];
  if (number) return { text: number };
  const text = known[name];
  // 实心的没有单独的字，就用空心的
  return text ? { text, font: SIGNS } : name.endsWith(".fill") ? sign(name.slice(0, -5)) : undefined;
}
