// 菜单栏图标：演示时变成实心，右键是各个辅助，开着的打勾。
import { type BarContent, type BarItem, menuBar, say } from "atlas-sdk";
import { effect } from "nsh";
import { type Aid, AIDS, isOn, nameOf, pen, presenting } from "./aids";

export function barNow(now: boolean, on: Aid[]): BarContent {
  const aids = on.map(nameOf).join(say("、", ", "));
  if (now) return { parts: [{ icon: "assets/on.svg" }], tip: aids ? say(`正在演示，已打开：${aids}`, `Presenting. On: ${aids}`) : say("正在演示", "Presenting") };
  return { tip: aids ? say(`已打开：${aids}`, `On: ${aids}`) : say("未在演示", "Not presenting") };
}
export const menuOf = (now: boolean, on: Aid[], drawing: "draw" | "zoom" | null): BarItem[] => [
  { command: "toggle", title: now ? say("结束演示模式", "End presentation mode") : say("开始演示模式", "Start presentation mode"), symbol: now ? "stop" : "play" }, "-",
  ...AIDS.map((aid) => ({ command: aid, title: nameOf(aid), on: on.includes(aid) })), "-",
  { command: "draw", on: drawing === "draw" }, { command: "zoom", on: drawing === "zoom" }, "-",
  { command: "setup", title: say("打开演示窗口", "Open the Presenting window"), symbol: "macwindow" },
];
export function keepBar(): void {
  effect(() => { if (menuBar.on()) menuBar.set(barNow(presenting(), AIDS.filter(isOn))); });
  effect(() => { if (menuBar.on()) menuBar.menu(menuOf(presenting(), AIDS.filter(isOn), pen())); });
}
