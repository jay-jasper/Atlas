// 菜单栏图标：平时是一只眼睛，有应用在用麦克风、摄像头、录屏时换成那几样，红的。
import { type BarContent, type BarItem, type BarPart, changeSetting, menuBar, say } from "atlas-sdk";
import { effect } from "nsh";
import { calm, doing, type Kind, type Live, mark, now, problem, type Tell, tell, trusted } from "./store";

/** 要紧的在前，Windows 的小方块只画第一样。 */
const ORDER: Kind[] = ["cam", "mic", "scr", "loc"];
const face = (kind: Kind): BarPart => (({ cam: { symbol: "video.fill" }, mic: { symbol: "mic" }, scr: { symbol: "display" }, loc: { symbol: "location" } }) as const)[kind];
/** `known` 是用户说过不用提醒的，照样画出来，只是不变红。 */
export function barNow(all: Live[], known: string[], quiet: string, wrong: boolean): BarContent {
  if (wrong) return { parts: [{ icon: "assets/bar.svg" }, { symbol: "exclamationmark.triangle" }], tip: quiet };
  if (!all.length) return { tip: quiet };
  const parts = ORDER.filter((kind) => all.some((one) => one.kind === kind)).map((kind): BarPart => ({
    ...face(kind), ...(kind !== "loc" && all.some((one) => one.kind === kind && !known.includes(mark(one))) && { color: "red" as const }),
  }));
  return { parts, small: parts.find((one) => one.color) ?? parts[0], tip: all.map((one) => say(`${one.name} 正在${doing(one.kind)}`, `${one.name} is ${doing(one.kind)}`)).join("\n") };
}
export const menuOf = (way: Tell): BarItem[] => [
  { command: "show", symbol: "clock.arrow.circlepath" }, "-",
  { title: say("通知", "Notifications"), symbol: way === "none" ? "bell.slash" : "bell", items: ([["both", say("麦克风和摄像头", "Microphone and camera")], ["all", say("包括录屏和定位", "Screen recording and location too")], ["none", say("不通知，仅记录", "None, just keep a log")]] as const).map(([value, title]) => ({ id: value, title, symbol: value === way ? "checkmark.circle.fill" : "circle", on: value === way })) },
];
export function keepBar(): void {
  menuBar.onItem((id) => changeSetting("tell", id));
  effect(() => { if (menuBar.on()) menuBar.set(barNow(now(), trusted(), calm(), problem() !== "")); });
  effect(() => { if (menuBar.on()) menuBar.menu(menuOf(tell())); });
}
