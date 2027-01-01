// 菜单栏图标：点击取色，旁边是刚取的颜色，中键再复制一次，右键列最近几个和各种写法。工具闲了就停，所以内容都留着。
import { type BarContent, type BarItem, copyText, menuBar, say } from "atlas-sdk";
import { effect, signal } from "nsh";
import { formats, parseColor } from "../shared/color";
import { hex, picked, written } from "./store";
import { swatch } from "./swatch";

const MOST = 8;
const IN_MENU = ["HEX", "RGB", "HSL", "OKLCH", "SwiftUI"];
export function barNow(last: string | undefined): BarContent {
  if (!last) return { keep: true, tip: say("点击取色", "Click to pick a color") };
  const image = { image: swatch(hex(last)) };
  return { keep: true, small: image, parts: [{ icon: "assets/bar.svg" }, image], tip: written(last) };
}
export const menuOf = (colors: string[]): BarItem[] => [
  { command: "pick", symbol: "plus.circle" }, "-",
  ...colors.slice(0, MOST).map((color, n) => ({
    title: written(color), image: swatch(hex(color)),
    items: formats(parseColor(color)!).filter((one) => IN_MENU.includes(one.name)).map((one) => ({ id: `copy ${n} ${one.name}`, title: one.text, note: one.name, symbol: "doc.on.doc" })),
  })), "-",
  { command: "palette", symbol: "photo" }, { command: "desk", symbol: "macwindow" },
];
/** 读好以前不能画：会把图标上留着的颜色盖掉。 */
const loaded = signal(false);
export function keepBar(): void {
  void picked.ready.then(() => loaded.set(true), (error: unknown) => console.warn(String(error)));
  effect(() => {
    if (!loaded() || !menuBar.on()) return;
    void menuBar.set(barNow(picked()[0]));
    menuBar.menu(menuOf(picked()));
  });
}
menuBar.onMiddle(async () => {
  const [last] = await picked.ready;
  if (!last) throw new Error(say("还没有取过颜色", "No colors picked yet"));
  await copyText(written(last));
});
menuBar.onItem(async (id) => {
  const [, n, ...format] = id.split(" ");
  const color = (await picked.ready)[Number(n)];
  if (color) await copyText(written(color, format.join(" ")));
});
