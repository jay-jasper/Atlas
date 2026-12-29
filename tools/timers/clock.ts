// 专注和休息轮着来的走法。时间都是毫秒，不碰系统时钟，好测。
export type Phase = "work" | "short" | "long";
export interface Clock {
  phase: Phase;
  /** 什么时候到点；停着就是 `null`。 */
  end: number | null;
  /** 停着时还剩多久。 */
  left: number;
  /** 这一轮做完了几个，满一轮就长休息。 */
  round: number;
  /** 上次看表是什么时候。 */
  seen: number;
  /** 这一段一共多长，延长的也算。 */
  total: number;
  /** 这次要做什么；休息完接着做，还是它。 */
  goal: string;
}
export interface Lengths {
  work: number;
  short: number;
  long: number;
  /** 几个以后长休息。 */
  every: number;
}
export const begin = (phase: Phase, lengths: Lengths, now: number, round = 0, goal = ""): Clock => ({ phase, end: now + lengths[phase], left: lengths[phase], round, seen: now, total: lengths[phase], goal });
export const remaining = (c: Clock, now: number) => Math.max(0, c.end === null ? c.left : c.end - now);
export const pause = (c: Clock, now: number): Clock => ({ ...c, end: null, left: remaining(c, now), seen: now });
export const resume = (c: Clock, now: number): Clock => ({ ...c, end: now + c.left, seen: now });
export const extend = (c: Clock, by: number): Clock => ({ ...c, total: c.total + by, ...(c.end === null ? { left: c.left + by } : { end: c.end + by }) });
/** 这一段真的走了多久，停着和睡着的不算。 */
export const spent = (c: Clock, now: number) => Math.max(0, c.total - remaining(c, now));
/** 每秒看一次。中间隔得太久是电脑睡着了，那段不算。 */
export function look(c: Clock, now: number): { clock: Clock; over: boolean } {
  if (c.end === null) return { clock: { ...c, seen: now }, over: false };
  const slept = now - c.seen;
  const end = slept > 15_000 ? c.end + slept : c.end;
  return { clock: { ...c, end, seen: now }, over: now >= end };
}
/** 到点以后接着是什么。 */
export function next(c: Clock, lengths: Lengths): { phase: Phase; round: number } {
  if (c.phase !== "work") return { phase: "work", round: c.phase === "long" ? 0 : c.round };
  const round = c.round + 1;
  return { phase: round >= lengths.every ? "long" : "short", round };
}
