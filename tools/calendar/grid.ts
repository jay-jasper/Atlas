// 日历的格子怎么排：哪几天、哪几行、重叠的怎么并排。时间都按这台电脑的钟面算，换夏令时那天也对得上格子。
export interface Slot { start: number; end: number; allDay: boolean }
export const DAY = 86_400_000;
const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0);
export const plusDays = (at: number, days: number) => { const d = new Date(at); return d.setDate(d.getDate() + days); };
export const minutesOf = (at: number) => { const d = new Date(at); return d.getHours() * 60 + d.getMinutes(); };
export const atMinute = (day: number, minutes: number) => new Date(day).setHours(0, minutes, 0, 0);
/** `first` 是一周从星期几开始，1 是周日，和系统一致。 */
export const weekOf = (at: number, first: number) => {
  const from = plusDays(midnight(at), -((new Date(at).getDay() - (first - 1) + 7) % 7));
  return Array.from({ length: 7 }, (_, i) => plusDays(from, i));
};
/** 一个月占的几个整周。 */
export function weeksOf(at: number, first: number): number[][] {
  const month = new Date(at).getMonth();
  const weeks: number[][] = [];
  for (let week = weekOf(new Date(at).setDate(1), first); !weeks.length || new Date(week[0]!).getMonth() === month; week = weekOf(plusDays(week[0]!, 7), first)) weeks.push(week);
  return weeks;
}
/** 全天的和一整天以上的，画成横条。 */
export const isLong = (e: Slot) => e.allDay || e.end - e.start >= DAY;

/** 没被占的第一条道。`free` 记着每条道占到哪里。 */
function lane(free: number[], from: number, to: number): number {
  const at = free.findIndex((end) => end <= from);
  const mine = at < 0 ? free.length : at;
  free[mine] = to;
  return mine;
}
export interface Bar<T> { item: T; from: number; to: number; lane: number }
/** 横条：从这一周的第几天到第几天（不含），在第几行。 */
export function bars<T extends Slot>(items: T[], days: number[]): Bar<T>[] {
  const free: number[] = [];
  const over = (e: T, day: number) => e.start < plusDays(day, 1) && (e.end > day || (e.allDay && e.end >= day));
  return items.filter((e) => isLong(e) && days.some((day) => over(e, day))).sort((a, b) => a.start - b.start || b.end - a.end).map((item) => {
    const from = days.findIndex((day) => over(item, day));
    const to = days.findLastIndex((day) => over(item, day)) + 1;
    return { item, from, to, lane: lane(free, from, to) };
  });
}
/** 月视图一格里不画成横条的，填在横条空出来的行里。 */
export function under<T extends Slot>(items: T[], day: number, index: number, above: Bar<T>[]): { item: T; lane: number }[] {
  const taken = new Set(above.filter((b) => b.from <= index && index < b.to).map((b) => b.lane));
  let at = -1;
  return items.filter((e) => !isLong(e) && midnight(e.start) === day).sort((a, b) => a.start - b.start).map((item) => {
    do at++; while (taken.has(at));
    return { item, lane: at };
  });
}

/** 再短也要画得下一行字。 */
const LEAST = 25;
export interface Block<T> { item: T; top: number; bottom: number; lane: number; lanes: number }
/** 一天里的方块，从第几分钟到第几分钟；时间撞上的并排，平分宽度。 */
export function blocks<T extends Slot>(items: T[], day: number): Block<T>[] {
  const end = plusDays(day, 1);
  const all = items.filter((e) => !isLong(e) && e.start < end && (e.end > day || e.start >= day)).map((item) => {
    const top = Math.min(item.start <= day ? 0 : minutesOf(item.start), 1440 - LEAST);
    return { item, top, bottom: Math.max(item.end >= end ? 1440 : minutesOf(item.end), top + LEAST), lane: 0, lanes: 1 };
  }).sort((a, b) => a.top - b.top || b.bottom - a.bottom);
  let [group, free]: [typeof all, number[]] = [[], []];
  for (const one of all) {
    // 和前面的都不挨着了，另起一组
    if (free.every((to) => to <= one.top)) [group, free] = [[], []];
    one.lane = lane(free, one.top, one.bottom);
    group.push(one);
    for (const each of group) each.lanes = free.length;
  }
  return all;
}
/** 换了结束的钟点，是同一天还是第二天：总在开始以后，而且不会一下子多出一天。 */
export function endAt(start: number, end: number, minutes: number): number {
  const next = atMinute(end, minutes);
  if (next <= start) return plusDays(next, 1);
  return next - start >= DAY && end - start < DAY ? plusDays(next, -1) : next;
}

const STEP = 15;
const snap = (minutes: number) => Math.round(minutes / STEP) * STEP;
/** 拖着挪几天、多少分钟：落在整刻钟上，长短不变，不挪过半夜。 */
export function shift<T extends Slot>(e: T, days: number, minutes: number): T {
  const start = e.allDay || !minutes ? plusDays(e.start, days) : atMinute(plusDays(e.start, days), Math.min(1440 - STEP, Math.max(0, snap(minutesOf(e.start) + minutes))));
  // 全天的按天数挪，换夏令时那天才不会差一小时
  return { ...e, start, end: e.allDay ? plusDays(e.end, days) : start + e.end - e.start };
}
/** 拖下边改长短：最短一刻钟，不拖过半夜；本来就过夜的还能过。 */
export function stretch<T extends Slot>(e: T, minutes: number): T {
  const [from, long] = [minutesOf(e.start), (e.end - e.start) / 60_000];
  return { ...e, end: e.start + Math.min(Math.max(1440 - from, long), Math.max(STEP, snap(from + long + minutes) - from)) * 60_000 };
}
