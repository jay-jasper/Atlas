// 额度：还剩多少、几时重置、照这样撑不撑得到、要不要提醒。只算，不碰界面。
export interface Limit {
  who: "Claude" | "Codex";
  used: number;
  minutes: number;
  /** 几点重置，毫秒；0 是没说。 */
  resets: number;
  /** 这个数是几点的。 */
  at: number;
}
const MINUTE = 60_000;
export const left = (l: Limit) => Math.max(0, Math.round(100 - l.used));
/** 过了重置的时间，旧数就不算了，用一次才知道新的。 */
export const over = (l: Limit, now: number) => l.resets > 0 && l.resets <= now;
/** 用到 70% 是橙，90% 是红。 */
export const level = (l: Limit): "fine" | "low" | "last" | "out" => (l.used >= 100 ? "out" : l.used >= 90 ? "last" : l.used >= 70 ? "low" : "fine");

/**
 * 照到现在为止的速度，到重置以前够不够。`lasts` 是撑得到，数字是大约几点用完，`null` 是说不准：
 * 才开始不到 3%、没说几点重置、数太旧（按它早该用完了）。
 */
export function pace(l: Limit, now: number): "lasts" | number | null {
  const whole = l.minutes * MINUTE;
  const spent = l.at - (l.resets - whole);
  if (!l.resets || !whole || over(l, now) || l.used >= 100 || spent < whole * 0.03 || spent > whole) return null;
  if (l.used <= 0) return "lasts";
  const end = l.at + ((100 - l.used) / l.used) * spent;
  return end >= l.resets ? "lasts" : end > now ? end : null;
}

/** 说过的：哪家的哪一段，那一段几点重置。 */
export type Said = Record<string, number>;
const LINE = 20;
/** 剩 20% 说一次。重置时间差不到半段的是同一次，各家报的时间会差几秒。 */
export function alerts(limits: Limit[], said: Said, now: number): { tell: Limit[]; said: Said } {
  const next = { ...said };
  const tell = limits.filter((l) => {
    const key = `${l.who} ${l.minutes}`;
    if (!l.resets || over(l, now) || 100 - l.used > LINE || Math.abs((said[key] ?? 0) - l.resets) < (l.minutes * MINUTE) / 2) return false;
    next[key] = l.resets;
    return true;
  });
  return { tell, said: next };
}
/** 还有多久，拆成天、小时、分钟，最多写两样。 */
export function parts(ms: number): { d: number; h: number; m: number } {
  const all = Math.max(0, Math.ceil(ms / MINUTE));
  const d = Math.floor(all / 1440);
  return { d, h: Math.floor(all / 60) % 24, m: d ? 0 : all % 60 };
}
