// 菜单栏图标：开着时旁边一根量条，是压了多暗。
import { type BarContent, type BarItem, say } from "atlas-sdk";

export const within = (level: number) => Math.min(90, Math.max(10, Math.round(Number.isFinite(level) ? level : 45)));
export const barNow = (on: boolean, level: number): BarContent =>
  on ? { parts: [{ icon: "assets/bar.svg" }, { meter: level / 100 }], tip: say(`压暗 ${level}%`, `Dimmed ${level}%`) } : { tip: say("压暗已关闭", "Dimming is off") };
export const menuOf = (on: boolean, level: number): BarItem[] => [
  { command: "toggle", symbol: "power" }, "-",
  ...[{ to: 25, title: say("浅", "Light"), symbol: "sun.max" }, { to: 45, title: say("中", "Medium"), symbol: "circle" }, { to: 70, title: say("深", "Dark"), symbol: "moon" }].map(({ to, ...one }) => ({ ...one, id: `level ${to}`, on: on && level === to })),
];
