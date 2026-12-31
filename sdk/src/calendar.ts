// 系统的日历和提醒事项。用户在“日历”“提醒事项”里加过的账号都在。只有 Mac。
// 除了清单里的权限，系统也要用户点头：先 `allow()`，没点头以前别的函数抛 `system`，`detail` 是 `calendar` 或 `reminders`。
import { call } from "./host";
import { type Job, job, listen } from "./job";

/** 系统让不让 Atlas 用。 */
export interface CalendarAccess {
  allowed: boolean;
  /** 系统已经问过了：再 `allow()` 也不会弹窗，要用 `system.guide` 带用户去系统设置。 */
  asked: boolean;
  /** 变了就是 Atlas 那边重开过，以前给的 `undo` 都不能用了。 */
  round: string;
}
/** 一份日历，或者提醒事项里的一个列表。 */
export interface CalendarList {
  id: string;
  title: string;
  /** 哪个账号的，例如 `iCloud`。 */
  account: string;
  color: string;
  writable: boolean;
  /** 不说放哪份时，新的放这里。 */
  default: boolean;
}
/** 多久一次。`other` 是别处定的、说不清的，改别的时原样留着。 */
export type EventRepeat = "" | "day" | "workday" | "week" | "month" | "year" | "other";
/** 时间都是 1970 年以来的毫秒。重复的日程每一次 `id` 都一样，要加上 `start` 才认得是哪一次。 */
export interface CalendarEvent {
  id: string;
  title: string;
  start: number;
  end: number;
  allDay: boolean;
  calendar: string;
  calendarId: string;
  color: string;
  place: string;
  /** 会议链接，从网址、地点和备注里认出来的。用 `join` 打开。 */
  link?: string;
  notes: string;
  /** 备注太长，这里只有开头。 */
  cut: boolean;
  /** 那份日历能不能改。 */
  writable: boolean;
  repeats: boolean;
  repeat: EventRepeat;
  /** 几位参加人。删了再撤销，参加人带不回来。 */
  guests: number;
}
export interface EventFields {
  title: string;
  place: string;
  notes: string;
  /** 哪份日历的 `id`；空的是默认那份。 */
  calendar: string;
  start: number;
  end: number;
  allDay: boolean;
  repeat: EventRepeat;
}
type Which = Pick<CalendarEvent, "id" | "start">;
const which = ({ id, start }: Which) => ({ id, start });
interface Seeing {
  /** 不要这几份日历里的。 */
  hidden?: string[];
}

export const calendar = {
  access: () => call<CalendarAccess>("calendar.access"),
  /** 请系统问用户，返回让不让。只有用户刚用过这个工具才行。 */
  allow: () => call<boolean>("calendar.allow"),
  /** 一周从星期几开始（1 是周日），一年的第一周至少有几天在那一年。照系统的“语言与地区”，不用权限。 */
  week: () => call<{ first: number; least: number }>("calendar.week"),
  lists: () => call<CalendarList[]>("calendar.lists"),
  /** 这一段里的，从早到晚，最长四年。取消了的、用户说了不去的没有。 */
  between: (from: number, to: number, options: Seeing & { limit?: number } = {}) => call<CalendarEvent[]>("calendar.between", { from, to, ...options }),
  /** 搜名字、地点和备注，往前八年往后四年，最多 200 个。重复的只给离现在最近的一次。 */
  search: (text: string, options: Seeing = {}): Job<CalendarEvent[]> => job("calendar.search", { text, ...options }),
  /**
   * 新建；写了 `event` 就是改它。`rest` 是这次和以后都改，换多久一次总是连以后一起改。要 `calendar.write`，下面两个也是。
   * `undo` 交给 `calendar.undo`，每个工具留最近 20 步。
   */
  save: (set: Partial<EventFields>, options: { event?: Which; rest?: boolean } = {}) => call<{ undo: string; id: string; start: number }>("calendar.save", { set, rest: options.rest, ...(options.event && which(options.event)) }),
  remove: (event: Which, options: { rest?: boolean } = {}) => call<{ undo: string }>("calendar.remove", { ...which(event), rest: options.rest }),
  undo: (undo: string) => call("calendar.undo", { undo }),
  /** 在“日历”里打开它。 */
  show: (event: Which) => call("calendar.show", which(event)),
  /** 进它的会。没有会议链接抛 `gone`。 */
  join: (event: Which) => call("calendar.join", which(event)),
  /** 日程变了、过了半夜、睡醒了、用户在系统设置里开了关了，都说一声，一开始先说一次。要看的自己再读。返回停下用的。 */
  onChanged: (heard: (access: CalendarAccess) => void, onEnd?: (why: string) => void) => listen("calendar.onChanged", {}, heard, onEnd),
};

/** 提醒事项里的一条。 */
export interface Reminder {
  id: string;
  title: string;
  list: string;
  listId: string;
  color: string;
  notes: string;
  /** 什么时候建的，1970 年以来的毫秒。 */
  made: number;
  /** 哪天到期，例如 `2026-12-31`；没定的没有。 */
  day?: string;
  /** 当天第几分钟；只定了哪天的没有。 */
  time?: number;
}
export interface ReminderFields {
  title: string;
  notes: string;
  /** 哪个列表的 `id`；空的是默认那个。 */
  list: string;
  /** 空的是不定日子。 */
  day: string;
  /** 要和 `day` 一起写。 */
  time: number;
  /** 打勾；`false` 是反悔。 */
  done: boolean;
}
export const reminders = {
  access: () => call<CalendarAccess>("reminders.access"),
  /** 请系统问用户，返回让不让。只有用户刚用过这个工具才行。 */
  allow: () => call<boolean>("reminders.allow"),
  lists: () => call<CalendarList[]>("reminders.lists"),
  /** 没做完的。写了 `from`、`to` 只要那一段里到期的。 */
  left: (options: { from?: number; to?: number } = {}) => call<Reminder[]>("reminders.left", options),
  /** 新建；写了 `id` 就是改它。要 `reminders.write`，下面两个也是。 */
  save: (set: Partial<ReminderFields>, id?: string) => call<{ undo: string; id: string }>("reminders.save", { set, id }),
  remove: (id: string) => call<{ undo: string }>("reminders.remove", { id }),
  undo: (undo: string) => call("reminders.undo", { undo }),
  /** 有变化就说一声，一开始先说一次。返回停下用的。 */
  onChanged: (heard: (access: CalendarAccess) => void, onEnd?: (why: string) => void) => listen("reminders.onChanged", {}, heard, onEnd),
};
