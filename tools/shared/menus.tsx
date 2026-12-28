// 当前应用的菜单，两个工具共用。
import { program } from "atlas-sdk";

export interface MenuItem {
  path: string;
  titles: string[];
  keys: string;
  on: boolean;
  checked: boolean;
}
export interface Menus {
  pid: number;
  app: string;
  id: string;
  icon: string;
  items: MenuItem[];
}
export const readMenus = (name: string, keys = false) => program.json<Menus>(name, ["menus", ...(keys ? ["keys"] : [])], { seconds: 15 });
export const clickMenu = (name: string, pid: number, item: MenuItem) => program.json(name, ["click", String(pid), item.path, item.titles.at(-1)!], { seconds: 10 });
/** 每个词都要出现，标题开头对上的排前面。 */
export function find<T extends { titles: string[] }>(items: T[], text: string): T[] {
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return items;
  const score = (item: T) => {
    const [title, all] = [item.titles.at(-1)!.toLowerCase(), item.titles.join(" ").toLowerCase()];
    if (!words.every((w) => all.includes(w))) return 0;
    return title.startsWith(words[0]!) ? 3 : words.every((w) => title.includes(w)) ? 2 : 1;
  };
  return items.map((item) => ({ item, s: score(item) })).filter((x) => x.s).sort((a, b) => b.s - a.s).map((x) => x.item);
}
