// 菜单栏图标：圆环画用得最多的那段额度用了多少，快满时变橙、变红。五分钟读一次，工具停了也留着。
import { type BarContent, type BarItem, type BarPart, menuBar, say } from "atlas-sdk";
import { effect } from "nsh";
import { canRead } from "./Connect";
import { limits, load, now, problem, resets, rest, stamp, usage, window } from "./data";
import { level, type Limit, over } from "./limits";

const ICON: BarPart = { icon: "assets/bar.svg" };
/** 最先会用完的那段。过了重置时间的旧数不算。 */
export const tightest = (all: Limit[], at: number) => all.filter((one) => !over(one, at)).sort((a, b) => b.used - a.used)[0];
/** 这么久没更新的，写明是几点的数。 */
const OLD_MS = 30 * 60_000;
export function barNow(all: Limit[], at: number, wrong = ""): BarContent {
  const most = tightest(all, at);
  if (!most) return { keep: true, tip: wrong || say("暂无额度信息。点击查看用量", "No limits to show yet. Click to see your usage") };
  const color = ({ fine: undefined, low: "orange", last: "red", out: "red" } as const)[level(most)];
  const ring: BarPart = { ring: Math.min(1, most.used / 100), ...(color && { color }) };
  const line = (one: Limit) => `${one.who} ${window(one.minutes)}  ${[rest(one), resets(one), at - one.at > OLD_MS ? say(`数据截至 ${stamp(one.at)}`, `as of ${stamp(one.at)}`) : ""].filter(Boolean).join(say("，", ", "))}`;
  return { keep: true, parts: [ICON, ring], small: ring, tip: all.filter((one) => !over(one, at)).map(line).join("\n") };
}
export const menuOf = (): BarItem[] => [
  { command: "show", symbol: "chart.bar" }, { id: "load", title: say("刷新", "Refresh"), symbol: "arrow.clockwise" },
  ...(canRead ? ["-" as const, { command: "claude", symbol: "link" }] : []),
];
export function keepBar(): void {
  menuBar.onItem(() => load(true));
  // 还没读过就不画，免得先闪回只有图标
  effect(() => { const [all, at, wrong] = [limits(), now(), problem()]; if (menuBar.on() && (all.length || wrong || usage())) menuBar.set(barNow(all, at, wrong)); });
  effect(() => { if (menuBar.on()) menuBar.menu(menuOf()); });
}
