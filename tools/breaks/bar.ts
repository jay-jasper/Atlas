// 菜单栏图标：离下次休息还有几分钟。
import { type BarContent, type BarItem, say } from "atlas-sdk";
import { type Clock, left, type Rules } from "./clock";

const ICON = { icon: "assets/bar.svg" };
/** 菜单里能推迟几分钟。 */
export const LATER = [5, 15, 30];
export function barNow(clock: Clock, rules: Rules): BarContent {
  if (clock.resting !== undefined) return { parts: [{ symbol: "cup.and.saucer" }], tip: say("正在休息", "On a break") };
  if (!rules.on) return { parts: [{ symbol: "eye.slash" }], tip: say("休息提醒已关闭", "Break reminders are off") };
  // 这时的分钟数一直停在 1，写出来是错的
  if (clock.held) return { parts: [ICON], tip: say("正在通话、录屏、全屏或专注，稍后再提醒", "You’re in a call, recording, full screen or focus session, so the reminder will wait") };
  const n = left(clock, rules);
  if (n < 1) return { parts: [ICON, { text: say("即将", "soon") }], small: { text: "0" }, tip: say("不到 1 分钟后休息", "Break in less than a minute") };
  const text = say(`${n} 分`, `${n}m`);
  return { parts: [ICON, { text, wide: text.replace(/\d/g, "0") }], small: { text: String(n) }, tip: say(`${n} 分钟后休息`, `Break in ${n} minute${n === 1 ? "" : "s"}`) };
}
export const menuOf = (on: boolean): BarItem[] => [
  { command: "now", symbol: "cup.and.saucer" }, "-",
  ...LATER.map((n) => ({ id: `later ${n}`, title: say(`推迟 ${n} 分钟`, `Postpone by ${n} minutes`), symbol: "clock", off: !on })), "-",
  { command: "toggle", title: say("休息提醒", "Break reminders"), symbol: "bell", on },
];
