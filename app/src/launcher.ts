// 搜索面板打开时的样子：搜索框多高，下面有没有内容。下面摆什么见 `home.ts`。
import { signal, Storage } from "nsh";
import { STYLES, type Style } from "./home";
import { chooseStyle, homeStyle } from "./tools";

const KEY = "launcher";
/** 搜索框的高度和长度，和默认的。长度只管“只有搜索框”时，下面有首页的总是和首页一样宽。 */
export const HEIGHT = { min: 44, max: 88, usual: 52 };
export const WIDTH = { min: 560, max: 800, usual: 640 };
type Range = typeof HEIGHT;
/** `search` 是只有搜索框，其他是下面用哪种摆法。 */
export const SHOWS = ["search", ...STYLES] as const;
export type Shows = (typeof SHOWS)[number];

const kept = signal({ plain: true, height: HEIGHT.usual, width: WIDTH.usual });
export const plain = () => kept().plain;
export const barHeight = () => kept().height;
export const barWidth = () => kept().width;
/** 字跟着搜索框变大：52 高的是 18。 */
export const barFont = (height = barHeight()) => Math.round(16 + (height - HEIGHT.min) / 4);
export const shows = (): Shows => (plain() ? "search" : homeStyle());

function change(next: Partial<ReturnType<typeof kept>>): void {
  kept.update((now) => ({ ...now, ...next }));
  void Storage.setItem(KEY, JSON.stringify(kept()));
}
export const setPlain = (on: boolean) => change({ plain: on });
export const setBarHeight = (height: number) => change({ height: inRange(height, HEIGHT) });
export const setBarWidth = (width: number) => change({ width: inRange(width, WIDTH) });
const inRange = (value: unknown, { min, max, usual }: Range) => (typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : usual);
export function chooseShows(next: Shows): void {
  change({ plain: next === "search" });
  if (next !== "search") chooseStyle(next satisfies Style);
}

export async function loadLauncher(): Promise<void> {
  try {
    const saved = JSON.parse((await Storage.getItem(KEY)) ?? "{}") as { plain?: unknown; height?: unknown; width?: unknown };
    kept.set({ plain: saved.plain !== false, height: inRange(saved.height, HEIGHT), width: inRange(saved.width, WIDTH) });
  } catch (error) {
    console.warn(String(error)); // 坏了就用默认的
  }
}
