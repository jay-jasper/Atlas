// 日历的状态：和本地程序说话、下一场、提醒。面板和大窗口都从这里拿。
import { activity, closePanel, look, notify, openCommand, program, type Running, say, setting, toast, widget } from "atlas-sdk";
import { signal } from "nsh";
import { saved } from "../shared/saved";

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
export interface Read {
  title: string;
  said: string;
  start: number;
  end: number;
  allDay: boolean;
}
type Message = { allowed?: boolean; asked?: boolean; calendars?: Calendar[]; events?: Event[]; soon?: Event[]; month?: string; days?: Day[]; first?: number; made?: string; in?: string; failed?: string; press?: boolean; busy?: string };
export const hidden = saved<string[]>("hidden", []);
export const allowed = signal<boolean | null>(null);
export const asked = signal(false);
export const calendars = signal<Calendar[]>([]);
export const events = signal<Event[]>([]);
export const soon = signal<Event[]>([]);
export const months = signal<Record<string, Day[]>>({});
export const first = signal(1);
let helper: Promise<Running> | undefined;
let told = "";
export const connect = () =>
  (helper ??= program.start<Message>("calendar", ["stay"], {
    message(m) {
      if (m.allowed !== undefined) { allowed.set(m.allowed); asked.set(m.asked ?? true); if (m.allowed) void hidden.ready.then(() => send({ hidden: hidden() })); show(); }
      if (m.calendars) calendars.set(m.calendars);
      if (m.events) events.set(m.events);
      if (m.soon) { soon.set(m.soon); show(); }
      if (m.month) { months.set({ ...months(), [m.month]: m.days! }); first.set(m.first ?? 1); }
      if (m.made) toast(say(`加进“${m.in}”了`, `Added to ${m.in}`));
      if (m.failed) toast(m.failed, true);
      if (m.press) void join();
      // 正在开会，整屏的换成普通通知
      if (m.busy) void remind(events().concat(soon()).find((e) => e.id === m.busy));
    },
    end: () => { helper = undefined; },
    keep: true,
  }));
export const send = async (message: object) => (await connect()).send(message);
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
/** 下一场；刚开始十分钟内的也算。 */
const next = () => soon().find((e) => !e.allDay && e.start > Date.now() - 600_000);
export async function join(): Promise<void> {
  const e = next();
  if (!e) return toast(say("一周内没有日程", "Nothing in the next week"));
  if (e.link) { closePanel(); await open(e.link); } else await openCommand("month");
}
function show(): void {
  const rows = soon().filter((e) => e.end > Date.now());
  widget.set({ rows: rows.slice(0, 5).map((e) => ({ id: e.link ? `link ${e.link}` : "", title: e.title, note: e.allDay ? dayName(e.start) : away(e.start), color: e.color })), empty: allowed() === false ? say("打开日历，允许 Atlas 读取", "Open Calendar to let Atlas read it") : say("一周内没有日程", "Nothing in the next week") });
}
/** 每 15 秒看一次：快到了就提醒，并且让岛倒着数。 */
export function tick(): void {
  const e = next();
  const lead = Number(setting("lead") ?? 5) * 60_000;
  if (e && e.start - Date.now() < 900_000) activity.set({ id: "next", title: e.title, until: e.start, note: e.link ? say("点一下入会", "Click to join") : e.place, command: "join" });
  else activity.end("next");
  const key = e ? `${e.id} ${e.start}` : "";
  if (e && lead > 0 && key !== told && e.start - Date.now() <= lead && e.start > Date.now() - 60_000) {
    told = key;
    void remind(e);
  }
  const cover = setting<string>("cover") ?? "off";
  const now = soon().find((one) => !one.allDay && Math.abs(one.start - Date.now()) <= 60_000 && !called.has(`${one.id} ${one.start}`) && (cover === "all" || one.link));
  if (cover !== "off" && now) {
    called.add(`${now.id} ${now.start}`);
    void send({ call: { id: now.id, title: now.title, start: now.start, time: span(now), place: now.place.startsWith("http") ? "" : now.place, link: now.link ?? "" } });
  }
  show();
}
/** 整屏提醒过的。 */
const called = new Set<string>();
async function remind(e: Event | undefined): Promise<void> {
  if (e) await notify({ id: "next", title: e.title, body: `${away(e.start)}  ${e.link ? say("点一下入会", "Click to join") : e.place}`, command: "join" });
}
/** 面板和大窗口各要看哪一段。合成一段去读，谁也不会把谁的冲掉。 */
const wanted = new Map<string, [number, number]>();
export function want(who: string, from: number, to: number): void {
  wanted.set(who, [from, to]);
  const all = [...wanted.values()];
  void send({ from: Math.min(...all.map((w) => w[0])), to: Math.max(...all.map((w) => w[1])) });
}
export const unwant = (who: string) => void wanted.delete(who);
export const monthKey = (at: number) => { const d = new Date(at); return `${d.getFullYear()}-${two(d.getMonth() + 1)}`; };
export const china = () => setting<string>("china") !== "off" && (setting<string>("china") === "on" || look().chinese);
/** 这个月的农历、节气和放假安排，没读过才去读。 */
export function needMonth(at: number): void {
  const [key, d] = [monthKey(at), new Date(at)];
  if (!months()[key]) void send({ month: key, y: d.getFullYear(), m: d.getMonth() + 1, china: china() });
}
export const dayInfo = (at: number): Day | undefined => months()[monthKey(at)]?.[new Date(at).getDate() - 1];
/** 这一天有没有它。 */
export function covers(e: Event, day: number): boolean {
  const end = new Date(day).setHours(24, 0, 0, 0);
  return e.start < end && (e.end > day || (e.allDay && e.end >= day));
}
export async function showCalendar(id: string, on: boolean): Promise<void> {
  await hidden.set(on ? hidden().filter((h) => h !== id) : [...hidden(), id]);
  await send({ hidden: hidden() });
}
/** 没有权限时怎么说，按钮做什么。 */
export const noAccess = () => ({
  text: asked() ? say("系统没让 Atlas 读日历。到“系统设置 › 隐私与安全性 › 日历”里打开，再回来", "macOS isn’t letting Atlas read your calendars. Turn it on in System Settings › Privacy & Security › Calendars, then come back") : say("系统会问要不要让 Atlas 读日历", "macOS will ask whether Atlas can read your calendars"),
  button: asked() ? say("去系统设置", "Open System Settings") : say("允许", "Allow"),
  run: () => (asked() ? open("x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_Calendars") : send({ ask: true })),
});
