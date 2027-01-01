// 菜单栏图标：旁边写现在这个桌面的名字或编号，右键一个桌面一项。
import { type BarContent, type BarItem, say, type Space, type SpacesNow } from "atlas-sdk";
import { type Names, plain, titleOf } from "./desks";

/** 图标旁最多写几个字。 */
const LONG = 12;
const short = (text: string) => { const all = [...text]; return all.length > LONG ? `${all.slice(0, LONG - 1).join("")}…` : text; };
const label = (one: Space, names: Names) => short(names[one.key] || (one.full ? plain(one) : String(one.number)));
/** 大概多宽：汉字算两个。 */
const room = (text: string) => [...text].reduce((sum, one) => sum + (one > "\u2e7f" ? 2 : 1), 0);

export function barNow(now: SpacesNow | null, names: Names, trouble: string): BarContent {
  const one = now?.spaces.find((space) => space.id === now.now);
  if (!now || !one) return trouble ? { tip: trouble } : {};
  // 照最宽的那个留地方，切换时左边别人的图标不动
  const wide = now.spaces.map((space) => label(space, names)).reduce((a, b) => (room(b) > room(a) ? b : a));
  const title = titleOf(one, names);
  const full = names[one.key] ? say(`${title}（${plain(one)}）`, `${title} (${plain(one)})`) : title;
  return { parts: [{ icon: "assets/bar.svg" }, { text: label(one, names), wide }], tip: say(`当前桌面：${full}`, `Current desktop: ${full}`) };
}

/** 带编号的系统符号只到 50。 */
const symbolOf = (one: Space) => (one.full || one.number > 50 ? "macwindow" : `${one.number}.square`);
export const menuOf = (now: SpacesNow | null, names: Names): BarItem[] => [
  ...(now?.spaces ?? []).map((one) => ({ id: `go ${one.id}`, title: titleOf(one, names), symbol: symbolOf(one), on: one.id === now!.now })), "-",
  { command: "left", symbol: "arrow.left" }, { command: "right", symbol: "arrow.right" }, { command: "back", symbol: "arrow.uturn.backward" }, "-",
  { command: "name", title: say("命名当前桌面…", "Name this desktop…"), symbol: "pencil" }, { command: "list", title: say("前往桌面…", "Go to a desktop…"), symbol: "magnifyingglass" },
];
