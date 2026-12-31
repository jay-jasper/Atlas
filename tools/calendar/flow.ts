// 该看哪一场：提醒、入会、菜单栏写什么。只算，不碰界面，也不读日历。
import { type BarContent, type BarItem, look, say } from "atlas-sdk";
import { minutesOf } from "./grid";
import type { Event } from "./live";

export type Timed = Pick<Event, "id" | "title" | "start" | "end" | "allDay" | "link">;
const MIN = 60_000;
export const HOUR = 60 * MIN;
/** 重复的日程编号都一样，要加上几点开始才认得是哪一次。 */
export const keyOf = (e: Pick<Event, "id" | "start">) => `${e.id} ${e.start}`;
/** 有钟点的、还没结束的。没写多长的，算它一分钟。 */
const left = <T extends Timed>(all: T[], now: number) => all.filter((e) => !e.allDay && Math.max(e.end, e.start + MIN) > now).sort((a, b) => a.start - b.start);

/** 现在该提醒的。每一场都看，挨着的、同时开始的都不漏。 */
export const due = <T extends Timed>(all: T[], now: number, lead: number, told: Set<string>): T[] =>
  lead > 0 ? all.filter((e) => !e.allDay && e.start - now <= lead && e.start > now - MIN && !told.has(keyOf(e))) : [];

/** 按“入会”能进的：正在开的和十分钟内要开的；都没有就是最近的下一场。多于一场要让用户选。 */
export function joinable<T extends Timed>(all: T[], now: number): T[] {
  const linked = left(all, now).filter((e) => e.link);
  const near = linked.filter((e) => e.start - now <= 10 * MIN);
  return near.length ? near : linked.filter((e) => e.start === linked[0]!.start);
}

/** 正在开的，和一小时内要开的。 */
export const near = <T extends Timed>(all: T[], now: number): T[] => left(all, now).filter((e) => e.start - now <= HOUR);

/** 最多 8 个汉字或 16 个字母，菜单栏一共只放得下 24 个字。 */
export function short(title: string, most = 16): string {
  let wide = 0;
  const all = [...title.trim()];
  const at = all.findIndex((c) => (wide += /[\u1100-\uffff]|[\u{10000}-\u{10ffff}]/u.test(c) ? 2 : 1) > most);
  return at < 0 ? all.join("") : `${all.slice(0, at).join("").trimEnd()}…`;
}
const two = (n: number) => String(n).padStart(2, "0");
const clock = (at: number) => `${two(Math.floor(minutesOf(at) / 60))}:${two(minutesOf(at) % 60)}`;
const midnight = (at: number, days = 0) => { const d = new Date(at); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime(); };

/** 图标旁写什么：`next` 一小时内的，`always` 多远的都写，`date` 只有日期。 */
export type Beside = "next" | "date" | "always";
/** 菜单栏现在说的是哪一场，怎么说。 */
export function subject<T extends Timed>(all: T[], now: number, how: Beside): { event: T; when: string; urgent: boolean; before: boolean } | null {
  const open = left(all, now);
  if (how === "date") return null;
  const urgent = open.filter((e) => e.link && e.start - now <= MIN && now - e.start < 2 * MIN).at(-1);
  if (urgent) return { event: urgent, when: say("现在", "now"), urgent: true, before: false };
  const next = open.find((e) => e.start > now);
  const on = open.filter((e) => e.start <= now).at(-1);
  // 正在开的让给十分钟内要开的
  if (on && !(next && next.start - now <= 10 * MIN)) {
    const rest = Math.max(1, Math.ceil((on.end - now) / MIN));
    return { event: on, when: rest < 60 ? say(`剩 ${rest} 分`, `${rest}m left`) : say(`到 ${clock(on.end)}`, `to ${clock(on.end)}`), urgent: false, before: false };
  }
  if (!next || (how === "next" && next.start - now > HOUR)) return null;
  const wait = Math.ceil((next.start - now) / MIN);
  const day = next.start < midnight(now, 1) ? "" : look().chinese && next.start < midnight(now, 2) ? "明天 " : `${new Date(next.start).toLocaleDateString(look().chinese ? "zh-CN" : "en-US", { weekday: "short" })} `;
  return { event: next, when: wait <= 60 ? say(`${wait} 分`, `${wait}m`) : `${day}${clock(next.start)}`, urgent: false, before: true };
}

export interface Showing { how: Beside; /** 不写标题。 */ plain: boolean; /** 看不看得到日历。 */ allowed: boolean }
export function barOf(all: Timed[], now: number, { how, plain, allowed }: Showing): BarContent {
  const date = `${new Date(now).getDate()}.calendar`;
  if (!allowed) return { parts: [{ symbol: date }], tip: say("还看不到你的日历", "Your calendars aren’t visible yet") };
  const one = subject(all, now, how);
  const write = (when: string) => {
    if (!one || plain) return when;
    const title = short(one.event.title || say("没有名字", "Untitled"), Math.min(16, 23 - when.length));
    return one.before ? `${when} ${title}` : `${title} ${when}`;
  };
  const soon = one ?? subject(all, now, "next");
  return {
    parts: [{ symbol: one?.urgent ? "video.fill" : date }, ...(one ? [{ text: write(one.when), wide: write(one.when.replace(/\b\d{1,2}(?= 分|m)/, "88")) }] : [])],
      // 不写标题的，多半在共享屏幕，悬停时也不说
    tip: soon ? `${plain ? "" : `${soon.event.title} `}${clock(soon.event.start)}–${clock(soon.event.end)}` : say("一小时内没有日程", "Nothing in the next hour"),
    alert: one?.urgent ?? false,
  };
}
/** 小窗最上面的“接下来”：一小时内的都列，最多三场；一小时内没有，就写再往后最近的一场。 */
export const upcoming = <T extends Timed>(all: T[], now: number): T[] => { const close = near(all, now).slice(0, 3); return close.length ? close : left(all, now).slice(0, 1); };
/** 右键菜单：最上面是快到的、能进的会。 */
export function menuOf(all: Timed[], now: number, plain: boolean): BarItem[] {
  const near = joinable(all, now).filter((e) => e.start - now <= HOUR);
  const name = (e: Timed, n: number) => (!plain ? say(`加入“${short(e.title, 32)}”`, `Join “${short(e.title, 32)}”`) : near.length > 1 ? say(`加入第 ${n + 1} 场`, `Join meeting ${n + 1}`) : say("加入会议", "Join meeting"));
  return [
    ...near.map((e, n) => ({ id: `join ${keyOf(e)}`, title: name(e, n), symbol: "video" })),
    ...near.map((e, n) => ({ id: `copy ${keyOf(e)}`, title: near.length > 1 ? (plain ? say(`复制第 ${n + 1} 场的链接`, `Copy link ${n + 1}`) : say(`复制“${short(e.title)}”的链接`, `Copy the link to “${short(e.title)}”`)) : say("复制会议链接", "Copy the meeting link"), symbol: "link" })),
    ...(near.length ? ["-"] : []),
    { id: "new", title: say("新建日程", "New event"), symbol: "plus.circle" }, "-",
    { command: "desk", symbol: "macwindow" }, { command: "month", symbol: "calendar" }, { command: "soon", symbol: "clock" }, "-",
    { id: "plain", title: say("菜单栏不写标题", "Leave out titles"), symbol: "eye.slash", on: plain }, { command: "calendars", symbol: "checklist" },
  ];
}
