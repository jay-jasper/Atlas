// 菜单栏图标：传输时显示圆环，传完打勾，过几秒回到只有图标。
import { type BarContent, menuBar, say } from "atlas-sdk";

const STAY_MS = 4000;
let back: ReturnType<typeof setTimeout> | undefined;
/** `all` 是正在传的每一个到哪了，`whole` 是刚有一个传完了。 */
export function barNow(all: number[], whole: boolean): BarContent {
  if (all.length) {
    const at = all.reduce((sum, one) => sum + one, 0) / all.length;
    return { parts: [{ icon: "assets/bar.svg" }, { ring: at }], tip: say(`正在传输 ${Math.floor(at * 100)}%`, `Transferring ${Math.floor(at * 100)}%`) };
  }
  return whole ? { parts: [{ symbol: "checkmark", color: "green" }], tip: say("传输完成", "Transfer complete") } : {};
}
export function paint(all: number[] = [], whole = false): void {
  clearTimeout(back);
  if (!menuBar.on()) return;
  menuBar.set(barNow(all, whole));
  if (!all.length && whole) back = setTimeout(paint, STAY_MS);
}
