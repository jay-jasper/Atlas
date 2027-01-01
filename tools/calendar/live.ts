// 日历的状态：读日程、提醒、改和撤销。面板、菜单栏和大窗口都从这里拿。
import { activity, apps, AtlasError, calendar, type CalendarEvent, type CalendarList, closePanel, copyText, type EventFields, look, notify, openCommand, openWindow, say, setting, system, toast, widget } from "atlas-sdk";
import { computed, signal } from "nsh";
import { saved } from "../shared/saved";
import { cover } from "./Cover";
import { due, joinable, keyOf, near, subject } from "./flow";
import { dateKey, holidays, refresh as refreshHolidays } from "./holidays";
import { moon, term } from "./lunar";
import { all as chores, tick as tickReminder } from "../todo/remind";
import { dateOf } from "../shared/when";

export interface Event extends CalendarEvent {
  /** 提醒事项里的才有：做完了没有。 */
  done?: boolean;
  /** 提醒事项晚了几天。 */
  late?: number;
}
export interface Day {
  /** 农历，节日优先。 */
  moon?: string;
  full?: string;
  term?: string;
  /** 放假是 `true`，调休上班是 `false`。 */
  off?: boolean;
  holiday?: string;
}
export const hidden = saved<string[]>("hidden", []);
/** 还不知道是 `null`。 */
export const allowed = signal<boolean | null>(null);
export const asked = signal(false);
/** 用户没让这个工具用日历，或者读不出来，为什么。 */
export const refused = signal("");
export const calendars = signal<CalendarList[]>([]);
export const events = signal<Event[]>([]);
export const soon = signal<Event[]>([]);
/** 一周从星期几开始，1 是周日。 */
export const first = signal(1);
/** 一年的第一周至少要有几天在那一年，周数照它算。 */
export const least = signal(4);
const REMINDER = "reminder ";
/** 到期的提醒事项，摆成日程的样子。过期没做的跟到今天，免得留在前几天看不见。 */
export const reminders = computed((): Event[] => chores().flatMap((one) => {
  if (!one.day) return [];
  const today = startOf(now());
  const day = dateOf(one.day).getTime();
  const late = one.done === undefined && day < today ? Math.round((today - day) / 86_400_000) : 0;
  const start = late ? today : one.time === undefined ? day : new Date(day).setHours(0, one.time);
  const allDay = late > 0 || one.time === undefined;
  return [{ id: REMINDER + one.id, title: one.title, start, end: allDay ? start : start + 1_800_000, allDay, calendar: one.list, calendarId: "", color: one.color, place: "", notes: one.notes, writable: false, repeats: false, repeat: "", guests: 0, cut: false, done: one.done !== undefined, ...(late ? { late } : {}) }];
}));
/** 格子里要画的：日程，加上到期的提醒事项。 */
export const agenda = computed((): Event[] => [...events(), ...reminders()]);
export const tickOff = (e: Pick<Event, "id">) => tickReminder(e.id.slice(REMINDER.length));
/** 每 15 秒走一次，菜单栏跟着它。 */
export const now = signal(Date.now());
let listening: Promise<unknown> | undefined;
let round = "";
/** 开始听日历有没有变，变了就重读。第一次 Atlas 会问用户让不让这个工具看，系统还不问。 */
export const connect = () =>
  (listening ??= calendar.onChanged((access) => {
    refused.set("");
    // Atlas 那边重开过，以前的撤销不了了
    if (round && round !== access.round) steps.set([]);
    round = access.round;
    allowed.set(access.allowed);
    asked.set(access.asked);
    void readWeek();
    if (access.allowed) return void refresh();
    for (const each of [events, soon, calendars]) each.set([]);
    show();
  }, () => { listening = undefined; setTimeout(() => void connect(), 30_000); }).catch((error: unknown) => {
    listening = undefined;
    refused.set(error instanceof Error ? error.message : String(error));
    allowed.set(false);
  }));
async function readWeek(): Promise<void> {
  const week = await calendar.week();
  first.set(week.first);
  least.set(week.least);
}
let [reads, spans] = [0, 0];
/** 全部重读一遍。后问的先到也不会被旧的盖掉。 */
export async function refresh(): Promise<void> {
  const n = ++reads;
  try {
    await hidden.ready;
    const at = Date.now();
    const [lists, week] = await Promise.all([calendar.lists(), calendar.between(at, at + 7 * 86_400_000, { hidden: hidden(), limit: 60 }), readSpan()]);
    if (n !== reads) return;
    calendars.set(lists);
    soon.set(week);
    show();
  } catch (error) {
    // 刚被收走权限的，过一会儿会再说一声
    if (!(error instanceof AtlasError && error.code === "system")) console.warn(String(error));
  }
}

// 改和撤销。怎么撤销记在 Atlas 那边，这里只记编号和说什么
const steps = signal<{ /** 第几步。 */ n: number; undo: string; text: string }[]>([]);
let serial = 0;
/** 最近做的一件，能撤销。 */
export const last = () => steps().at(-1);
async function step(text: string, run: () => Promise<{ undo: string }>): Promise<void> {
  const { undo } = await run();
  steps.update((all) => [...all.slice(-19), { n: ++serial, undo, text }]);
  await refresh();
}
export type Fields = EventFields;
const brief = (title: string) => (title.length > 24 ? `${title.slice(0, 24)}…` : title || say("未命名", "Untitled"));
export const add = (one: Omit<Fields, "place" | "notes" | "calendar"> & Partial<Fields>) => step(say(`已添加“${brief(one.title)}”`, `Added “${brief(one.title)}”`), () => calendar.save(one));
/** `rest` 是这次和以后都改。 */
export const edit = (e: Event, set: Partial<Fields>, rest = false) => step(say(`已更改“${brief(set.title ?? e.title)}”`, `Changed “${brief(set.title ?? e.title)}”`), () => calendar.save(set, { event: e, rest }));
export const remove = (e: Event, rest = false) => step(say(`已删除“${brief(e.title)}”`, `Deleted “${brief(e.title)}”`), () => calendar.remove(e, { rest }));
export async function undo(): Promise<void> {
  const one = last();
  if (!one) return;
  // 撤销不成也不再留着，不然更早的几步永远轮不到
  steps.update((all) => all.filter((s) => s !== one));
  await calendar.undo(one.undo);
  await refresh();
}
export const showInCalendar = (e: Event) => calendar.show(e);
/** 进它的会。 */
export const enter = (e: Pick<Event, "id" | "start">) => calendar.join(e);
export const openReminders = () => apps.open("com.apple.reminders");
/** 新日程放进哪份。 */
export const target = () => calendars().find((c) => c.writable && c.default) ?? calendars().find((c) => c.writable);

/** 搜到的；`null` 是没在搜。 */
export const found = signal<Event[] | null>(null);
let seeking: ReturnType<typeof calendar.search> | undefined;
export function find(text: string): void {
  seeking?.stop();
  seeking = undefined;
  if (!text.trim()) return found.set(null);
  const mine = (seeking = calendar.search(text.trim(), { hidden: hidden() }));
  mine.then((all) => { if (seeking === mine) found.set(all); }, (error: unknown) => { if (seeking === mine) console.warn(String(error)); });
}

export const two = (n: number) => String(n).padStart(2, "0");
export const clock = (at: number) => { const d = new Date(at); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
export const startOf = (at: number) => new Date(at).setHours(0, 0, 0, 0);
export const dayName = (at: number) => {
  const n = Math.round((startOf(at) - startOf(Date.now())) / 86_400_000);
  return n === 0 ? say("今天", "Today") : n === 1 ? say("明天", "Tomorrow") : new Date(at).toLocaleDateString(look().chinese ? "zh-CN" : "en-US", { month: "long", day: "numeric", weekday: "short" });
};
export const span = (e: { start: number; end: number; allDay: boolean }) => (e.allDay ? say("全天", "All day") : `${clock(e.start)}–${clock(e.end)}`);
const away = (at: number) => { const n = Math.ceil((at - Date.now()) / 60_000); return n <= 0 ? say("已开始", "Started") : n < 60 ? say(`${n} 分钟后`, `in ${n} min`) : n < 1440 ? say(`${Math.floor(n / 60)} 小时后`, `in ${Math.floor(n / 60)} h`) : dayName(at); };
/** 大窗口打开着这一场。 */
export const lookAt = (e: Pick<Event, "id" | "start">) => openWindow("desk", { id: `event ${keyOf(e)}` });
/** `key` 是指定了哪一场，例如点了它的提醒。能进的不止一场就列出来选。 */
export async function join(key?: string): Promise<void> {
  const one = key ? soon().find((e) => keyOf(e) === key) : undefined;
  const all = one ? [one].filter((e) => e.link) : joinable(soon(), Date.now());
  if (all.length > 1) return openCommand("soon", { id: "join" });
  if (all[0]) { closePanel(); await enter(all[0]); return; }
  const next = one ?? near(soon(), Date.now())[0] ?? soon().find((e) => !e.allDay && e.start > Date.now());
  if (next) lookAt(next);
  else toast(say("一周内没有日程", "No events in the next week"));
}
function show(): void {
  const rows = soon().filter((e) => e.end > Date.now());
  widget.set({ rows: rows.slice(0, 5).map((e) => ({ id: keyOf(e), title: e.title, note: e.allDay ? dayName(e.start) : away(e.start), color: e.color })), empty: allowed() === false ? say("打开日历并允许 Atlas 读取", "Open Calendar to let Atlas read it") : say("一周内没有日程", "No events in the next week") });
}
/** 提醒过的、整屏提醒过的。 */
const [told, called] = [new Set<string>(), new Set<string>()];
/** 每 15 秒看一次：快到了就提醒，并且让岛倒着数。 */
export function tick(): void {
  const at = Date.now();
  now.set(at);
  const one = subject(soon(), at, "next");
  if (one && (one.urgent || (one.before && one.event.start - at < 900_000))) activity.set({ id: "next", title: one.event.title, until: one.event.start, note: one.event.link ? say("点击加入", "Click to join") : one.event.place, command: "join", input: { id: keyOf(one.event) } });
  else activity.end("next");
  for (const e of due(soon(), at, Number(setting("lead") ?? 5) * 60_000, told)) {
    told.add(keyOf(e));
    void remind(e);
  }
  const which = setting<string>("cover") ?? "off";
  const full = soon().find((e) => !e.allDay && Math.abs(e.start - at) <= 60_000 && !called.has(keyOf(e)) && (which === "all" || e.link));
  if (which !== "off" && full) {
    called.add(keyOf(full));
    // 正在开会，整屏的换成普通通知
    void cover({ title: full.title, start: full.start, about: [span(full), full.place.startsWith("http") ? "" : full.place].filter(Boolean).join("   "), ...(full.link ? { join: () => enter(full) } : {}) }).then((shown) => { if (!shown) void remind(full); }, (error: unknown) => console.warn(String(error)));
  }
  show();
}
/** 每场一条，挨着的两场谁也不顶掉谁。 */
const remind = (e: Event) => notify({ id: keyOf(e), title: e.title, body: `${away(e.start)}  ${e.link ? say("点击加入", "Click to join") : e.place}`.trim(), command: "join", input: { id: keyOf(e) } });
/** 面板、菜单栏小窗和大窗口各要看哪一段。合成一段去读，谁也不会把谁的冲掉。 */
const wanted = new Map<string, [number, number]>();
export function want(who: string, from: number, to: number): void {
  wanted.set(who, [from, to]);
  if (allowed()) void hidden.ready.then(readSpan).catch((error: unknown) => console.warn(String(error)));
}
async function readSpan(): Promise<void> {
  const n = ++spans;
  const all = [...wanted.values()];
  if (!all.length) return;
  const found = await calendar.between(Math.min(...all.map((w) => w[0])), Math.max(...all.map((w) => w[1])), { hidden: hidden() });
  if (n === spans) events.set(found);
}
export const unwant = (who: string) => void wanted.delete(who);
export const monthKey = (at: number) => { const d = new Date(at); return `${d.getFullYear()}-${two(d.getMonth() + 1)}`; };
export const china = () => setting<string>("china") !== "off" && (setting<string>("china") === "on" || look().chinese);
/** 看看那一年的放假安排有没有变。 */
export function needMonth(at: number): void {
  if (china()) void refreshHolidays(new Date(at).getFullYear());
}
/** 农历和节气算过的留着。 */
const moons = new Map<number, Day>();
export function dayInfo(at: number): Day | undefined {
  if (!china()) return undefined;
  const date = new Date(at);
  const [y, m, d] = [date.getFullYear(), date.getMonth() + 1, date.getDate()];
  let sky = moons.get(at);
  if (!sky) {
    const [found, turn] = [moon(y, m, d), term(y, m, d)];
    sky = { ...(found ? { moon: found.short, full: found.full } : {}), ...(turn ? { term: turn } : {}) };
    moons.set(at, sky);
  }
  const holiday = holidays(y)[dateKey(y, m, d)];
  return holiday ? { ...sky, off: holiday.off, holiday: holiday.name } : sky;
}
/** 这一天有没有它。 */
export function covers(e: Pick<Event, "start" | "end" | "allDay">, day: number): boolean {
  const end = new Date(day).setHours(24, 0, 0, 0);
  return e.start < end && (e.end > day || (e.allDay && e.end >= day));
}
export async function showCalendar(id: string, on: boolean): Promise<void> {
  await hidden.set(on ? hidden().filter((h) => h !== id) : [...hidden(), id]);
  await refresh();
}
/** 复制给别人看的：“12月30日 周三 14:00–15:30”。 */
export const copyLink = async (e: Pick<Event, "link">) => { if (e.link) { await copyText(e.link); toast(say("已复制会议链接", "Meeting link copied")); } };
/** 没有权限时怎么说，按钮做什么。 */
export const noAccess = () => (refused() ? { text: refused(), button: say("重试", "Try again"), run: connect } : {
  text: asked() ? say("系统未允许 Atlas 读取日历。请在“系统设置 › 隐私与安全性 › 日历”中开启，之后会立即显示在这里", "macOS hasn’t allowed Atlas to read your calendars. Turn it on in System Settings › Privacy & Security › Calendars and they’ll appear here right away") : say("显示日程、按时提醒和添加日程都需要读取日历。你的日程不会发送到其他地方", "To show your events, remind you and add new ones, this needs to read your calendars. Your events aren’t sent anywhere"),
  button: asked() ? say("打开系统设置", "Open System Settings") : say("允许访问日历", "Allow calendar access"),
  run: () => (asked() ? system.guide("calendar") : calendar.allow()),
});
