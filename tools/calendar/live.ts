// 日历的状态：和本地程序说话、提醒、改和撤销。面板、菜单栏和大窗口都从这里拿。
import { activity, closePanel, copyText, look, notify, openCommand, openWindow, program, type Running, say, setting, toast, widget } from "atlas-sdk";
import { computed, signal } from "nsh";
import { saved } from "../shared/saved";
import { due, joinable, keyOf, near, subject } from "./flow";
import type { Often } from "./said";
import { all as chores, tick as tickReminder } from "../todo/remind";
import { dateOf } from "../shared/when";

export interface Event {
  id: string;
  title: string;
  start: number;
  end: number;
  allDay: boolean;
  calendar: string;
  color: string;
  place: string;
  /** 会议链接。 */
  link?: string;
  notes: string;
  /** 那份日历能不能改。 */
  writable: boolean;
  repeats: boolean;
  repeat: Often;
  calendarId: string;
  /** 几位参加人。撤销带不回来，所以删以前要问。 */
  guests: number;
  /** 备注太长，这里只有开头。 */
  cut: boolean;
  /** 提醒事项里的才有：做完了没有。 */
  done?: boolean;
  /** 提醒事项晚了几天。 */
  late?: number;
}
export interface Calendar {
  id: string;
  title: string;
  account: string;
  color: string;
  writable: boolean;
  default: boolean;
}
export interface Day {
  day: number;
  /** 农历，节日优先。 */
  moon?: string;
  full?: string;
  term?: string;
  /** 放假是 `true`，调休上班是 `false`。 */
  off?: boolean;
  holiday?: string;
}
type Message = { hello?: boolean; allowed?: boolean; asked?: boolean; calendars?: Calendar[]; events?: Event[]; soon?: Event[]; month?: string; days?: Day[]; first?: number; least?: number; done?: number; failed?: string; busy?: string; found?: Event[]; for?: number };
export const hidden = saved<string[]>("hidden", []);
/** 还不知道是 `null`。 */
export const allowed = signal<boolean | null>(null);
export const asked = signal(false);
export const calendars = signal<Calendar[]>([]);
export const events = signal<Event[]>([]);
export const soon = signal<Event[]>([]);
export const months = signal<Record<string, Day[]>>({});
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
let helper: Promise<Running> | undefined;
export const connect = () =>
  (helper ??= program.start<Message>("calendar", ["stay"], {
    message(m) {
      if (m.hello) restarted();
      if (m.allowed !== undefined) { allowed.set(m.allowed); asked.set(m.asked ?? true); if (m.allowed) void hidden.ready.then(() => send({ hidden: hidden() })); show(); }
      if (m.calendars) calendars.set(m.calendars);
      if (m.events) events.set(m.events);
      if (m.soon) { soon.set(m.soon); show(); }
      if (m.month) { months.set({ ...months(), [m.month]: m.days! }); first.set(m.first ?? 1); least.set(m.least ?? 4); }
      if (m.found && m.for === seeking) found.set(m.found);
      if (m.done !== undefined) { const one = waiting.get(m.done); waiting.delete(m.done); if (m.failed) one?.no(new Error(m.failed)); else one?.ok(); }
      // 正在开会，整屏的换成普通通知
      if (m.busy) { const e = soon().find((one) => one.id === m.busy); if (e) void remind(e); }
    },
    end: () => { helper = undefined; restarted(); },
    keep: true,
  }));
export const send = async (message: object) => (await connect()).send(message);

// 改和撤销。每一步都等本地程序说成了没有；怎么撤销记在它那边，这里只记说什么
let serial = 0;
const waiting = new Map<number, { ok: () => void; no: (error: Error) => void }>();
async function act(what: string, more: object): Promise<number> {
  const n = ++serial;
  const done = new Promise<void>((ok, no) => waiting.set(n, { ok, no }));
  try {
    await send({ do: what, n, ...more });
  } catch (error) {
    waiting.delete(n);
    throw error;
  }
  await done;
  return n;
}
const steps = signal<{ n: number; text: string }[]>([]);
/** 最近做的一件，能撤销。 */
export const last = () => steps().at(-1);
const step = async (text: string, what: string, more: object) => { const n = await act(what, more); steps.update((all) => [...all.slice(-19), { n, text }]); };
/** 本地程序重来了：没等到的算没成，以前的撤销不了，要看哪一段再说一遍。 */
function restarted(): void {
  for (const one of waiting.values()) one.no(new Error(say("刚才没做成，再试一次", "That didn’t go through. Try again")));
  waiting.clear();
  steps.set([]);
  if (wanted.size) tellSpan();
}
export type Fields = { title: string; place: string; notes: string; calendar: string; start: number; end: number; allDay: boolean; repeat: Often };
const brief = (title: string) => (title.length > 24 ? `${title.slice(0, 24)}…` : title || say("没有名字", "Untitled"));
export const add = (one: Omit<Fields, "place" | "notes" | "calendar"> & Partial<Fields>) => step(say(`加了“${brief(one.title)}”`, `Added “${brief(one.title)}”`), "create", { set: one });
/** `rest` 是这次和以后都改。 */
export const edit = (e: Event, set: Partial<Fields>, rest = false) => step(say(`改好了“${brief(set.title ?? e.title)}”`, `Changed “${brief(set.title ?? e.title)}”`), "edit", { id: e.id, at: e.start, set, rest });
export const remove = (e: Event, rest = false) => step(say(`删掉了“${brief(e.title)}”`, `Deleted “${brief(e.title)}”`), "remove", { id: e.id, at: e.start, rest });
export async function undo(): Promise<void> {
  const one = last();
  if (!one) return;
  // 撤销不成也不再留着，不然更早的几步永远轮不到
  steps.update((all) => all.filter((s) => s !== one));
  await act("undo", { of: one.n });
}
export const showInCalendar = (e: Event) => act("show", { id: e.id, at: e.start });
/** 新日程放进哪份。 */
export const target = () => calendars().find((c) => c.writable && c.default) ?? calendars().find((c) => c.writable);

/** 搜到的；`null` 是没在搜。 */
export const found = signal<Event[] | null>(null);
let seeking = 0;
export function find(text: string): void {
  seeking++;
  if (text.trim()) void send({ find: text.trim(), for: seeking });
  else found.set(null);
}

export const open = (link: string) => program.json("calendar", ["open", link]);
export const two = (n: number) => String(n).padStart(2, "0");
export const clock = (at: number) => { const d = new Date(at); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
export const startOf = (at: number) => new Date(at).setHours(0, 0, 0, 0);
export const dayName = (at: number) => {
  const n = Math.round((startOf(at) - startOf(Date.now())) / 86_400_000);
  return n === 0 ? say("今天", "Today") : n === 1 ? say("明天", "Tomorrow") : new Date(at).toLocaleDateString(look().chinese ? "zh-CN" : "en-US", { month: "long", day: "numeric", weekday: "short" });
};
export const span = (e: { start: number; end: number; allDay: boolean }) => (e.allDay ? say("全天", "All day") : `${clock(e.start)}–${clock(e.end)}`);
const away = (at: number) => { const n = Math.ceil((at - Date.now()) / 60_000); return n <= 0 ? say("开始了", "Started") : n < 60 ? say(`${n} 分钟后`, `in ${n} min`) : n < 1440 ? say(`${Math.floor(n / 60)} 小时后`, `in ${Math.floor(n / 60)} h`) : dayName(at); };
/** 大窗口打开着这一场。 */
export const lookAt = (e: Pick<Event, "id" | "start">) => openWindow("desk", { id: `event ${keyOf(e)}` });
/** `key` 是指定了哪一场，例如点了它的提醒。能进的不止一场就列出来选。 */
export async function join(key?: string): Promise<void> {
  const one = key ? soon().find((e) => keyOf(e) === key) : undefined;
  const all = one ? [one].filter((e) => e.link) : joinable(soon(), Date.now());
  if (all.length > 1) return openCommand("soon", { id: "join" });
  if (all[0]) { closePanel(); await open(all[0].link!); return; }
  const next = one ?? near(soon(), Date.now())[0] ?? soon().find((e) => !e.allDay && e.start > Date.now());
  if (next) lookAt(next);
  else toast(say("一周内没有日程", "Nothing in the next week"));
}
function show(): void {
  const rows = soon().filter((e) => e.end > Date.now());
  widget.set({ rows: rows.slice(0, 5).map((e) => ({ id: keyOf(e), title: e.title, note: e.allDay ? dayName(e.start) : away(e.start), color: e.color })), empty: allowed() === false ? say("打开日历，允许 Atlas 读取", "Open Calendar to let Atlas read it") : say("一周内没有日程", "Nothing in the next week") });
}
/** 提醒过的、整屏提醒过的。 */
const [told, called] = [new Set<string>(), new Set<string>()];
/** 每 15 秒看一次：快到了就提醒，并且让岛倒着数。 */
export function tick(): void {
  const at = Date.now();
  now.set(at);
  const one = subject(soon(), at, "next");
  if (one && (one.urgent || (one.before && one.event.start - at < 900_000))) activity.set({ id: "next", title: one.event.title, until: one.event.start, note: one.event.link ? say("点一下入会", "Click to join") : one.event.place, command: "join", input: { id: keyOf(one.event) } });
  else activity.end("next");
  for (const e of due(soon(), at, Number(setting("lead") ?? 5) * 60_000, told)) {
    told.add(keyOf(e));
    void remind(e);
  }
  const cover = setting<string>("cover") ?? "off";
  const full = soon().find((e) => !e.allDay && Math.abs(e.start - at) <= 60_000 && !called.has(keyOf(e)) && (cover === "all" || e.link));
  if (cover !== "off" && full) {
    called.add(keyOf(full));
    void send({ call: { id: full.id, title: full.title, start: full.start, time: span(full), place: full.place.startsWith("http") ? "" : full.place, link: full.link ?? "" } });
  }
  show();
}
/** 每场一条，挨着的两场谁也不顶掉谁。 */
const remind = (e: Event) => notify({ id: keyOf(e), title: e.title, body: `${away(e.start)}  ${e.link ? say("点一下入会", "Click to join") : e.place}`.trim(), command: "join", input: { id: keyOf(e) } });
/** 面板、菜单栏小窗和大窗口各要看哪一段。合成一段去读，谁也不会把谁的冲掉。 */
const wanted = new Map<string, [number, number]>();
export function want(who: string, from: number, to: number): void {
  wanted.set(who, [from, to]);
  tellSpan();
}
function tellSpan(): void {
  const all = [...wanted.values()];
  void send({ from: Math.min(...all.map((w) => w[0])), to: Math.max(...all.map((w) => w[1])) });
}
export const unwant = (who: string) => void wanted.delete(who);
export const monthKey = (at: number) => { const d = new Date(at); return `${d.getFullYear()}-${two(d.getMonth() + 1)}`; };
export const china = () => setting<string>("china") !== "off" && (setting<string>("china") === "on" || look().chinese);
/** 换了要不要农历，就是另一份。 */
const infoKey = (at: number) => `${monthKey(at)}${china() ? " cn" : ""}`;
/** 这个月的农历、节气和放假安排，没读过才去读。 */
export function needMonth(at: number): void {
  const [key, d] = [infoKey(at), new Date(at)];
  if (!months()[key]) void send({ month: key, y: d.getFullYear(), m: d.getMonth() + 1, china: china() });
}
export const dayInfo = (at: number): Day | undefined => months()[infoKey(at)]?.[new Date(at).getDate() - 1];
/** 这一天有没有它。 */
export function covers(e: Pick<Event, "start" | "end" | "allDay">, day: number): boolean {
  const end = new Date(day).setHours(24, 0, 0, 0);
  return e.start < end && (e.end > day || (e.allDay && e.end >= day));
}
export async function showCalendar(id: string, on: boolean): Promise<void> {
  await hidden.set(on ? hidden().filter((h) => h !== id) : [...hidden(), id]);
  await send({ hidden: hidden() });
}
/** 复制给别人看的：“12月30日 周三 14:00–15:30”。 */
export const copyLink = async (e: Pick<Event, "link">) => { if (e.link) { await copyText(e.link); toast(say("复制了会议链接", "Meeting link copied")); } };
/** 没有权限时怎么说，按钮做什么。 */
export const noAccess = () => ({
  text: asked() ? say("系统没让 Atlas 读日历。到“系统设置 › 隐私与安全性 › 日历”里打开，几秒后这里就有了", "macOS isn’t letting Atlas read your calendars. Turn it on in System Settings › Privacy & Security › Calendars and they’ll show up here") : say("要看到你的日程、到点提醒、把新的写进去，得先允许读日历。日程不会发到别处", "To show your events, remind you and add new ones, this needs to read your calendars. Your events aren’t sent anywhere"),
  button: asked() ? say("去系统设置", "Open System Settings") : say("允许读日历", "Allow calendar access"),
  run: () => (asked() ? open("x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_Calendars") : send({ ask: true })),
});
