// 给 AI 和“连着做”用的。只看和新建，不改不删；用户藏起来的日历不给。
import { abilities, calendar, type CalendarEvent } from "atlas-sdk";
import { dateOf, keyOf } from "../shared/when";
import { add, clock, hidden } from "./live";

const DAY = 86_400_000;
/** 2 月 30 日这样的，写出来不是原来那天。 */
const real = (name: string, day: string) => {
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || keyOf(dateOf(day)) !== day) throw new Error(`${name} must be a real date like 2026-01-31`);
  return dateOf(day);
};
const after = (day: Date, n: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate() + n);
const when = (at: number, allDay = false) => `${keyOf(new Date(at))}${allDay ? "" : ` ${clock(at)}`}`;
const shown = (e: CalendarEvent) => ({
  title: e.title, start: when(e.start, e.allDay), end: when(e.end, e.allDay), calendar: e.calendar,
  ...(e.allDay && { allDay: true }), ...(e.place && { place: e.place }), ...(e.link && { link: e.link }), ...(e.notes && { notes: e.notes.slice(0, 1000) }), ...(e.repeats && { repeats: true }),
});
abilities({
  async list({ from, to, text, limit }) {
    const first = real("from", from ?? keyOf(new Date()));
    const last = to ? real("to", to) : after(first, 6);
    if (last < first) throw new Error("to is before from");
    if (last.getTime() - first.getTime() > 366 * DAY) throw new Error("Ask for a year at most");
    const words = String(text).toLowerCase().split(/\s+/).filter(Boolean);
    const all = await calendar.between(first.getTime(), after(last, 1).getTime(), { hidden: await hidden.ready });
    const found = all.filter((e) => words.every((word) => `${e.title} ${e.place} ${e.notes}`.toLowerCase().includes(word)));
    return { now: when(Date.now()), total: found.length, items: found.slice(0, limit).map(shown) };
  },
  async add({ title, day, time, minutes, place, notes }) {
    const name = String(title).trim();
    if (!name) throw new Error("title is empty");
    const date = real("day", day);
    const at = time ? /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(time) : null;
    if (time && !at) throw new Error("time must look like 15:00");
    const start = at ? new Date(date).setHours(Number(at[1]), Number(at[2])) : date.getTime();
    const end = at ? start + minutes * 60_000 : start;
    // 和用户自己加的一样，能在日历里撤销
    await add({ title: name, start, end, allDay: !at, repeat: "", place: place ?? "", notes: notes ?? "" });
    return { title: name, start: when(start, !at), end: when(end, !at) };
  },
});
