// 菜单栏图标：滚轮调鼠标所在的那块屏，中键马上恢复；画面被压着时旁边有个月亮。
import { type BarContent, type BarItem, changeSetting, type Display, menuBar, say, setting } from "atlas-sdk";
import { effect } from "nsh";
import { all, deep, dimmed, nameOf, nudge, percent, restore, trouble } from "./desk";

/** 系统管亮度的屏会自己变，变了没人告诉我们，所以不写是多少。 */
function line(d: Display): string[] {
  if (deep(d) && d.values.dark) return [`${d.name}  ${nameOf("dark")} ${percent(d.values.dark)}`];
  return d.how === "system" || d.values.light === undefined ? [] : [`${d.name}  ${nameOf("light")} ${percent(d.values.light)}`];
}
export function barNow(now: Display[] | null, problem: string): BarContent {
  if (!now?.length) return { tip: problem || (now ? say("未找到显示器", "No displays found") : say("正在连接显示器", "Contacting your displays")) };
  const tip = now.flatMap(line).join("\n") || say("在图标上滚动可调节亮度", "Scroll on the icon to adjust brightness");
  return now.some(dimmed) ? { parts: [{ icon: "assets/bar.svg" }, { symbol: "moon.fill" }], small: { symbol: "moon.fill" }, tip } : { tip };
}
/** 有内建屏也有外接屏，才说得上跟随。 */
export const menuOf = (now: Display[] | null, follow: boolean): BarItem[] => [
  { command: "show", symbol: "slider.horizontal.3" }, "-",
  { command: "brighter", icon: "assets/brighter.svg" }, { command: "dimmer", icon: "assets/dimmer.svg" }, { command: "restore", icon: "assets/restore.svg" },
  ...(now?.some((d) => d.inside) && now.some((d) => !d.inside) ? ["-", { id: "follow", title: say("跟随内建显示器的亮度", "Follow the built-in display"), symbol: "link", on: follow }] : []),
];

/** 滚得再快也一格一格走，隔这么久一格；停手以后最多再走几格。 */
const PACE_MS = 50;
const MOST = 3;
let owed = 0;
let walking = false;
function walk(): void {
  walking = owed !== 0;
  if (!walking) return;
  const up = owed > 0;
  owed -= up ? 1 : -1;
  nudge(up, true).catch(() => { owed = 0; });
  setTimeout(walk, PACE_MS);
}
export function keepBar(): void {
  menuBar.onScroll((steps) => {
    if (!all()?.length) return;
    // 换了方向，没走完的不算
    const sum = owed * steps < 0 ? steps : owed + steps;
    owed = Math.min(MOST, Math.max(-MOST, Math.trunc(sum)));
    if (!walking) walk();
  });
  menuBar.onMiddle(restore);
  const follow = () => setting<boolean>("follow") ?? false;
  menuBar.onItem((id) => (id === "follow" ? changeSetting("follow", !follow()) : undefined));
  effect(() => { if (menuBar.on()) menuBar.set(barNow(all(), trouble())); });
  effect(() => { if (menuBar.on()) menuBar.menu(menuOf(all(), follow())); });
}
