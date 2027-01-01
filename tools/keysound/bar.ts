// 菜单栏图标：关着是灰的，开着时旁边的量条是音量。滚动调音量，中键开关，右键换音色。
import { type BarContent, type BarItem, type BarPart, menuBar, perform, say } from "atlas-sdk";
import { effect, signal } from "nsh";
import { change, flip, now, type Options, packs, problem, sample } from "./keys";

const ICON: BarPart = { icon: "assets/bar.svg" };
/** 滚一格调百分之五，和设置里的拉杆一样。 */
export const louder = (volume: number, steps: number) => Math.round(Math.min(1, Math.max(0, volume + steps / 20)) * 20) / 20;
/** `aim` 是正在滚到多大声，没在滚是 `null`。 */
export function barNow({ on, pack, volume }: Options, wrong: string, aim: number | null): BarContent {
  if (!on) return { parts: [{ ...ICON, color: "gray" }], tip: say("键盘音效已关闭", "Key sounds are off") };
  if (wrong) return { parts: [ICON, { symbol: "exclamationmark.triangle" }], small: { symbol: "exclamationmark.triangle" }, tip: wrong };
  const meter: BarPart = { meter: aim ?? volume };
  const loud = Math.round((aim ?? volume) * 100);
  const name = packs().find((one) => one.value === pack)?.title ?? "";
  return { parts: [ICON, meter], small: aim === null ? ICON : meter, tip: say(`键盘音效：${name}，音量 ${loud}%`, `Key sounds: ${name}, volume ${loud}%`) };
}
export const menuOf = ({ on, pack }: Options): BarItem[] => [
  { command: "toggle", title: on ? say("关闭键盘音效", "Turn off key sounds") : say("打开键盘音效", "Turn on key sounds"), symbol: "power" },
  { id: "sample", title: say("试听", "Play a sample"), symbol: "play.fill" }, "-",
  ...packs().map((one) => ({ id: `pack ${one.value}`, title: one.title, symbol: "keyboard", on: one.value === pack })), "-",
  { command: "setup", title: say("设置", "Settings"), symbol: "gearshape" },
];

/** 停下来多久才真的改：改一次要存一次、响一声。 */
const SETTLE_MS = 200;
const aim = signal<number | null>(null);
let settling: ReturnType<typeof setTimeout> | undefined;
async function settle(): Promise<void> {
  const to = aim();
  if (to === null) return;
  try {
    if (to !== now().volume) await change({ volume: to });
  } finally {
    if (aim() === to) aim.set(null);
  }
}
export function keepBar(): void {
  menuBar.onScroll((steps) => {
    if (!now().on || problem()) return; // 没在响时滚轮多半是路过
    aim.set(louder(aim() ?? now().volume, steps));
    clearTimeout(settling);
    settling = setTimeout(() => void perform(settle), SETTLE_MS);
  });
  menuBar.onMiddle(flip);
  menuBar.onItem((id) => (id === "sample" ? sample() : change({ pack: id.slice("pack ".length) })));
  effect(() => { if (menuBar.on()) menuBar.set(barNow(now(), problem(), aim())); });
  effect(() => { if (menuBar.on()) menuBar.menu(menuOf(now())); });
}
