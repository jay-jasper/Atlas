// 一句话变成一个日程。认时间在 shared/when.ts，和待办是同一份。
import { atMinute, plusDays } from "./grid";
import { dateOf, readEvent, type Repeat } from "../shared/when";

/** 多久一次。`other` 是别处定的、这里说不清的，原样留着。 */
export type Often = Repeat | "year" | "other";
export interface Slot { start: number; end: number; allDay: boolean; repeat: Often }
/** `base` 是没说清的时候用的，例如点在哪一格。`found` 是真的从话里认出了什么。 */
export function settle(words: string, base: Slot, now = Date.now()): Slot & { title: string; found: boolean } {
  const said = readEvent(words, new Date(now));
  if (said.day === null && said.time === null) return { ...base, title: said.title, found: false };
  // 只说了几点，就是用户正看着的那一天；看着的是今天，过了的点算明天
  const today = new Date(now).setHours(0, 0, 0, 0);
  const own = new Date(base.start).setHours(0, 0, 0, 0);
  const day = said.dated || said.repeat || own === today ? dateOf(said.day!).getTime() : own;
  const repeat = said.repeat || base.repeat;
  if (said.time !== null) { const start = atMinute(day, said.time); return { title: said.title, start, end: start + (said.minutes ?? 60) * 60_000, allDay: false, repeat, found: true }; }
  // 只说了哪天：原来点着几点就还是几点
  if (base.allDay) return { title: said.title, start: day, end: day, allDay: true, repeat, found: true };
  const days = Math.round((day - own) / 86_400_000);
  return { title: said.title, start: plusDays(base.start, days), end: plusDays(base.end, days), allDay: false, repeat, found: true };
}
