// 保持唤醒到什么时候：写成话，菜单栏里显示什么、菜单里有什么。这里不碰电脑。
import { type BarContent, type BarItem, say } from "atlas-sdk";

/** 什么时候停。都不写就是一直，直到用户停掉。 */
export interface Kept {
  until?: number;
  app?: { pid: number; name: string };
  /** 下载文件夹里的都下完。 */
  downloads?: boolean;
  /** 拔掉电源就停。 */
  plugged?: boolean;
}
export const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
export const about = (now: Kept) =>
  now.app ? say(`直到 ${now.app.name} 退出`, `Until ${now.app.name} quits`)
  : now.downloads ? say("直到下载完", "Until downloads finish")
  : now.plugged ? say("直到拔掉电源", "Until you unplug")
  : now.until ? say(`到 ${clock(now.until)}`, `Until ${clock(now.until)}`)
  : say("一直，直到你停掉", "Until you stop it");
export const lasting = (minutes: number) => (minutes < 60 ? say(`${minutes} 分钟`, `${minutes} minutes`) : say(`${minutes / 60} 小时`, minutes === 60 ? "1 hour" : `${minutes / 60} hours`));
/** 菜单栏里写的还剩多久，短。 */
export function brief(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  const [h, m] = [Math.floor(minutes / 60), minutes % 60];
  return h ? say(`${h} 时 ${m} 分`, `${h}h ${m}m`) : say(`${m} 分`, `${m}m`);
}
/** `last` 是上次选的几分钟，0 是一直。 */
export function barNow(now: Kept | null, last: number, at: number): BarContent {
  if (!now) return { tip: last ? say(`点一下，${lasting(last)}内不让电脑睡`, `Click to keep your Mac awake for ${lasting(last)}`) : say("点一下，不让电脑睡", "Click to keep your Mac awake") };
  const text = now.until ? brief(now.until - at) : "";
  return { tip: say(`没让电脑睡，${about(now)}。点一下停`, `Keeping your Mac awake. ${about(now)}. Click to stop`), parts: [{ icon: "assets/bar-on.svg" }, ...(text ? [{ text, wide: text.replace(/\d/g, "0") }] : [])] };
}
export function menuOf(now: Kept | null): BarItem[] {
  const span = (minutes: number): BarItem => ({ command: "toggle", text: String(minutes), title: lasting(minutes), symbol: "clock" });
  return [
    now ? { command: "toggle", title: say("停止", "Stop"), note: about(now), symbol: "stop.circle" } : { command: "toggle", title: say("别让电脑睡", "Keep awake"), symbol: "cup.and.saucer" }, "-",
    span(30), span(60), span(120),
    { command: "toggle", text: "0", title: say("一直，直到我停掉", "Until I stop it"), symbol: "infinity", on: now !== null && !now.until && !now.app && !now.downloads && !now.plugged }, "-",
    { command: "downloads", symbol: "arrow.down.circle", on: now?.downloads === true },
    { command: "plugged", text: "now", symbol: "powerplug", on: now?.plugged === true }, "-",
    { command: "start", title: say("别的时间…", "Another time…"), symbol: "ellipsis.circle" },
  ];
}
