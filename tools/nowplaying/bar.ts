// 菜单栏图标：旁边写歌名，中键暂停，滚动换歌，点开是封面和进度。
import { apps, type BarContent, type BarItem, type BarPart, changeSetting, media, menuBar, say, setting } from "atlas-sdk";
import { effect } from "nsh";
import { now, press, trouble } from "./player";
import type { Now } from "./song";

/** 图标旁写什么。 */
export type Beside = "title" | "both" | "none";
const BESIDES: { value: Beside; title: () => string }[] = [
  { value: "title", title: () => say("歌名", "Title") }, { value: "both", title: () => say("歌名和歌手", "Title and artist") }, { value: "none", title: () => say("仅图标", "Icon only") },
];
/** 最宽占几格，一个汉字算两格。再长会把别的图标挤没。 */
const WIDE = 28;
export function cut(text: string, most = WIDE): string {
  const all = [...text.replace(/\s+/g, " ").trim()];
  let wide = 0;
  const end = all.findIndex((one) => (wide += one.codePointAt(0)! > 0x2e7f ? 2 : 1) > most);
  return end < 0 ? all.join("") : `${all.slice(0, end).join("").trimEnd()}…`;
}

const ICON: BarPart = { icon: "assets/bar.svg" };
export function barNow(n: Now | null, beside: Beside, wrong = ""): BarContent {
  if (wrong) return { parts: [ICON, { symbol: "exclamationmark.triangle" }], tip: wrong };
  if (!n?.title) return { tip: say("没有正在播放的内容", "Nothing playing") };
  const on = (n.rate ?? 0) > 0;
  const text = beside === "none" ? "" : cut([n.title, beside === "both" ? n.artist : ""].filter(Boolean).join(" – "));
  const face: BarPart = on ? ICON : { symbol: "pause" };
  return {
    parts: [face, ...(text ? [{ text, ...(!on && { color: "gray" as const }) }] : [])], small: face,
    tip: [on ? "" : say("已暂停", "Paused"), n.title, n.artist].filter(Boolean).join("  "),
  };
}
export function menuOf(n: Now | null, beside: Beside): BarItem[] {
  const on = (n?.rate ?? 0) > 0;
  return [
    { command: "toggle", title: on ? say("暂停", "Pause") : say("播放", "Play"), symbol: on ? "pause" : "play.fill" }, { command: "next", symbol: "forward" }, { command: "previous", symbol: "backward" }, "-",
    ...(n?.title && n.app && n.from?.name ? [{ id: "open", title: say(`打开“${n.from.name}”`, `Open ${n.from.name}`), symbol: "arrow.up.forward.app" }] : []),
    { command: "show", symbol: "macwindow" },
    ...(menuBar.can("wide") ? [{ title: say("图标旁显示", "Show next to the icon"), symbol: "music.note", items: BESIDES.map((one) => ({ id: `beside ${one.value}`, title: one.title(), symbol: one.value === beside ? "checkmark.circle.fill" : "circle", on: one.value === beside })) }] : []),
  ];
}

/** 滚够几格才换一首；停这么久才算下一次，触控板松手以后的惯性都算在同一次里。 */
const ENOUGH = 3;
const QUIET_MS = 400;
/** 收滚轮，滚够了才说换哪首，一次滚动最多换一首。 */
export function turner(): (steps: number, at: number) => "next" | "previous" | null {
  let [sum, last, done] = [0, -Infinity, false];
  return (steps, at) => {
    if (at - last > QUIET_MS) [sum, done] = [0, false];
    last = at;
    if (done) return null;
    sum = sum * steps < 0 ? steps : sum + steps; // 换了方向，前面的不算
    if (Math.abs(sum) < ENOUGH) return null;
    done = true;
    return sum < 0 ? "next" : "previous";
  };
}

export function keepBar(): void {
  const turn = turner();
  menuBar.onScroll((steps) => {
    const way = now()?.title ? turn(steps, Date.now()) : null;
    // 滚轮路过也会碰到，没换成不弹提示
    return way ? media.press(way).catch((error: unknown) => console.warn(String(error))) : undefined;
  });
  menuBar.onMiddle(press("toggle"));
  menuBar.onItem((id) => (id === "open" ? now()?.app && apps.open(now()!.app!) : changeSetting("beside", id.slice("beside ".length))));
  const beside = () => setting<Beside | undefined>("beside") ?? "title";
  effect(() => { if (menuBar.on()) menuBar.set(barNow(now(), beside(), trouble())); });
  effect(() => { if (menuBar.on()) menuBar.menu(menuOf(now(), beside())); });
}
