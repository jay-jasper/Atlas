// 菜单栏图标：有人想发来时橙色，传的时候显示圆环，传完打勾。
import { type BarContent, type BarItem, say } from "atlas-sdk";

const ICON = "assets/bar.svg";
/** `from` 是谁在等回答，空的是没有；`parts` 是正在传的每一件到哪了。 */
export function barNow(from: string, parts: number[], finished: boolean): BarContent {
  if (from) return { parts: [{ icon: ICON, color: "orange" }], tip: say(`${from} 想向你发送内容，点击查看`, `${from} wants to send you something. Click to view.`) };
  if (parts.length) {
    const at = parts.reduce((sum, one) => sum + one, 0) / parts.length;
    return { parts: [{ icon: ICON }, { ring: at }], tip: say(`正在传输 ${Math.floor(at * 100)}%`, `Transferring ${Math.floor(at * 100)}%`) };
  }
  return finished ? { parts: [{ symbol: "checkmark", color: "green" }], tip: say("传输完成", "Transfer complete") } : {};
}
export const menuOf = (from: string, moving: boolean): BarItem[] => [
  ...(from ? [{ command: "answer", title: say(`查看 ${from} 发来的内容`, `View what ${from} is sending`), symbol: "tray.and.arrow.down" }, "-"] : []),
  { command: "list" }, { command: "send" },
  ...(moving ? [{ id: "cancel", title: say("取消传输", "Cancel transfer"), symbol: "xmark" }] : []),
  "-", { command: "got" },
];
