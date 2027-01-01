// 菜单栏图标：关着时旁边一个暂停，放不出来时整个变红，右键换最近用过的。
import { type BarContent, type BarItem, say } from "atlas-sdk";
import { nameOf } from "../shared/files";

export interface Item { kind: "web" | "video"; address: string }
export interface Options {
  on: boolean;
  battery: boolean;
  /** 编号是哪块屏，`all` 是没单独设的那些。 */
  items: Record<string, Item>;
}
const ICON = { icon: "assets/bar.svg" };
const short = (text: string) => (text.length > 40 ? `${text.slice(0, 39)}…` : text);
export const titleOf = (item: Item) => short(item.kind === "web" ? item.address.replace(/^https?:\/\//, "").replace(/\/$/, "") : nameOf(item.address));
/** 换上一个，放到最近用过的最前面。 */
export const withRecent = (all: Item[], item: Item) => [item, ...all.filter((one) => one.address !== item.address)].slice(0, 8);
/** 有屏幕单独设过的，不能一下全换掉，只留设置那一项。 */
export const single = ({ items }: Options) => Object.keys(items).every((id) => id === "all");
export function barNow(options: Options, trouble: string | null): BarContent {
  const all = [...new Set(Object.values(options.items).map(titleOf))];
  if (!all.length) return { tip: say("尚未设置壁纸", "No wallpaper set") };
  if (!options.on) return { parts: [ICON, { symbol: "pause.fill" }], tip: say("网页壁纸已关闭", "Web wallpaper is off") };
  return trouble ? { parts: [ICON], alert: true, tip: trouble } : { parts: [ICON], tip: all.join(say("、", ", ")) };
}
export const menuOf = (options: Options, recent: Item[]): BarItem[] => [
  { command: "toggle", title: options.on && Object.keys(options.items).length ? say("关闭壁纸", "Turn wallpaper off") : say("打开壁纸", "Turn wallpaper on"), symbol: options.on ? "pause" : "play" }, "-",
  ...(single(options) && recent.length ? [...recent.map((one) => ({ id: `use ${one.address}`, title: titleOf(one), symbol: one.kind === "web" ? "globe" : "film.stack", on: options.items.all?.address === one.address })), "-"] : []),
  { command: "setup", title: say("更换壁纸…", "Change wallpaper…"), symbol: "photo" },
];
