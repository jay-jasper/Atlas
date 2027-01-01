// 菜单栏：点一下翻选中的字，拖一张图片、中键框一块也翻，见 `App.tsx`。右键菜单里能换平时翻成什么，在运行时才打得上勾。
import { type BarItem, menuBar, say } from "atlas-sdk";
import { effect } from "nsh";
import { LANGUAGES } from "../shared/languages";
import { WINDOWS } from "../shared/models";
import { now, offered, usual } from "./engine";
import { sorted } from "./tongues";

export const menuOf = (mine: string, languages = LANGUAGES): BarItem[] => [
  { command: "translate", symbol: "character.bubble" }, { command: "shot", symbol: "rectangle.dashed" }, { command: "replace", symbol: "text.insert" }, ...(WINDOWS ? [] : [{ command: "look", symbol: "character.book.closed" }]), "-",
  { command: "desk", symbol: "book" },
  { title: say("默认翻译为", "Translate to by default"), symbol: "globe", items: languages.map(({ value, title }) => ({ command: "into", text: value, title, symbol: "character.bubble", on: value === mine })) },
];
/** 图标没放出来就什么都不算。 */
export function keepBar(): void {
  effect(() => { if (menuBar.on()) menuBar.menu(menuOf(now().mine, sorted(usual()).filter((one) => offered(one.value)))); });
}
