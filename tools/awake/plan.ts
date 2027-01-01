// 保持唤醒到什么时候：写成话，菜单栏里显示什么、菜单里有什么。这里不碰电脑。
import { type BarContent, type BarItem, say } from "atlas-sdk";

/** 什么时候停。都不写就是一直，直到用户停掉。 */
export interface Kept {
  until?: number;
  /** 什么时候开始的，算圆环用。有 `until` 才写。 */
  from?: number;
  app?: { pid: number; name: string };
  /** 下载文件夹里的都下完。 */
  downloads?: boolean;
  /** 拔掉电源就停。 */
  plugged?: boolean;
}
export const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
export const about = (now: Kept) =>
  now.app ? say(`直到 ${now.app.name} 退出`, `Until ${now.app.name} quits`)
  : now.downloads ? say("直到下载完成", "Until downloads finish")
  : now.plugged ? say("直到断开电源", "Until you unplug")
  : now.until ? say(`到 ${clock(now.until)}`, `Until ${clock(now.until)}`)
  : say("一直，直到手动停止", "Until you stop it");
export const lasting = (minutes: number) => (minutes < 60 ? say(`${minutes} 分钟`, `${minutes} minutes`) : say(`${minutes / 60} 小时`, minutes === 60 ? "1 hour" : `${minutes / 60} hours`));
/** 菜单栏里写的还剩多久，短。 */
export function brief(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  const [h, m] = [Math.floor(minutes / 60), minutes % 60];
  return h ? say(`${h} 时 ${m} 分`, `${h}h ${m}m`) : say(`${m} 分`, `${m}m`);
}
/** 滚轮一格加减几分钟。 */
const NOTCH = 5 * 60_000;
const DAY = 86_400_000;
/** 往下滚最少留五分钟，不会滚着滚着就停了；往上最多到一天以后。 */
export const moved = (until: number, steps: number, now: number) =>
  steps < 0 ? Math.min(until, Math.max(now + NOTCH, until + steps * NOTCH)) : Math.max(until, Math.min(now + DAY, until + steps * NOTCH));
/** `last` 是上次选的几分钟，0 是一直。 */
export function barNow(now: Kept | null, last: number, at: number): BarContent {
  if (!now) return { tip: last ? say(`点击让电脑保持唤醒 ${lasting(last)}`, `Click to keep your Mac awake for ${lasting(last)}`) : say("点击让电脑保持唤醒", "Click to keep your Mac awake") };
  const text = now.until ? brief(now.until - at) : "";
  return { tip: say(`正在保持唤醒，${about(now)}。点击停止`, `Keeping your Mac awake. ${about(now)}. Click to stop`), parts: [{ icon: "assets/bar-on.svg" }, ...(now.until && now.from ? [{ ring: (now.until - at) / (now.until - now.from) }] : []), ...(text ? [{ text, wide: text.replace(/\d/g, "0") }] : [])] };
}
export function menuOf(now: Kept | null): BarItem[] {
  const span = (minutes: number): BarItem => ({ command: "toggle", text: String(minutes), title: lasting(minutes), symbol: "clock" });
  return [
    now ? { command: "toggle", title: say("停止", "Stop"), note: about(now), symbol: "stop.circle" } : { command: "toggle", title: say("保持唤醒", "Keep awake"), symbol: "cup.and.saucer" }, "-",
    span(30), span(60), span(120),
    { command: "toggle", text: "0", title: say("一直，直到手动停止", "Until I stop it"), symbol: "infinity", on: now !== null && !now.until && !now.app && !now.downloads && !now.plugged }, "-",
    { command: "downloads", symbol: "arrow.down.circle", on: now?.downloads === true },
    { command: "plugged", text: "now", symbol: "powerplug", on: now?.plugged === true }, "-",
    { command: "start", title: say("其他时间…", "Other time…"), symbol: "ellipsis.circle" },
  ];
}
