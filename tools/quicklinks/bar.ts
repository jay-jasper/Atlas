// 菜单栏图标的右键菜单：用户自己的链接，用得多的在前。
import { type BarItem, say } from "atlas-sdk";
import { holesOf, isWeb, type Link, placeOf } from "./links";

const MOST = 10;
/** 打开以前还要用户填字。 */
export const asksFirst = (link: Link) => holesOf(link.target).some((hole) => hole.kind === "ask");
export const symbolOf = ({ target }: Link) => (placeOf(target).app ? "app" : isWeb(target) ? "globe" : target.startsWith("{") ? "link" : "folder");
/** 一样多的照原来的先后。 */
export const byUse = (links: Link[], uses: Record<string, number>) => [...links].sort((a, b) => (uses[b.id] ?? 0) - (uses[a.id] ?? 0));

export const menuOf = (links: Link[]): BarItem[] => [
  ...links.slice(0, MOST).map((link) => ({ id: `go ${link.id}`, title: asksFirst(link) ? `${link.name}…` : link.name, symbol: symbolOf(link) })), "-",
  { command: "all", title: say("查看全部", "Show all"), symbol: "list.bullet" }, { command: "new", symbol: "plus" },
];
