// 每分钟记一条，留 24 小时；一直超过上限才算数。
export interface Memory {
  used: number;
  all: number;
  compressed: number;
  swap: number;
  /** 系统说的内存压力：1 正常，2 有点紧，4 很紧。 */
  pressure: number;
}
export interface Sample {
  cpu: number;
  cores: number[];
  gpu: number | null;
  memory: Memory;
  read: number;
  write: number;
  down: number;
  up: number;
  free: number;
  size: number;
  fans: number[];
}
export interface Minute {
  /** 第几分钟，从 1970 年算。 */
  at: number;
  cpu: number;
  memory: number;
  down: number;
  up: number;
}
export const DAY = 24 * 60;

/** 把几次取样合成一分钟的平均。换了一分钟时，返回上一分钟的。 */
export function averager() {
  let at = 0;
  let list: Sample[] = [];
  return (sample: Sample, now: number): Minute | null => {
    const minute = Math.floor(now / 60_000);
    let done: Minute | null = null;
    if (minute !== at && list.length) {
      const mean = (of: (s: Sample) => number) => list.reduce((sum, s) => sum + of(s), 0) / list.length;
      done = { at, cpu: mean((s) => s.cpu), memory: mean((s) => (100 * s.memory.used) / s.memory.all), down: mean((s) => s.down), up: mean((s) => s.up) };
      list = [];
    }
    at = minute;
    list.push(sample);
    return done;
  };
}
/** 24 小时分成 `count` 段，每段取平均；没记录的是 `null`，不当成 0。 */
export function slots(minutes: Minute[], of: (m: Minute) => number, now: number, count = 144): (number | null)[] {
  const end = Math.floor(now / 60_000);
  const width = DAY / count;
  const sums = Array.from({ length: count }, () => ({ sum: 0, n: 0 }));
  for (const minute of minutes) {
    const slot = sums[Math.floor((minute.at - (end - DAY) - 1) / width)];
    if (slot) (slot.sum += of(minute)), slot.n++;
  }
  return sums.map(({ sum, n }) => (n ? sum / n : null));
}
/** 连着几分钟都超过才提醒一次，降下来以后重新算。 */
export function alarm() {
  let since: number | null = null;
  let told = false;
  return (over: boolean, minutes: number, now: number): boolean => {
    if (!over) {
      since = null;
      told = false;
      return false;
    }
    since ??= now;
    if (told || now - since < minutes * 60_000) return false;
    told = true;
    return true;
  };
}

export interface Point {
  at: number;
  value: number;
}
/** 从 `from` 到 `to` 的一条线。太密时相邻几次合成一点；按钟点分段，时间往前走时线不会抖。 */
export function curve<T extends { at: number }>(list: T[], of: (one: T) => number | null, from: number, to: number, count = 150): Point[] {
  const step = (to - from) / count;
  const slots: { slot: number; at: number; sum: number; n: number }[] = [];
  for (const one of list) {
    const value = one.at < from || one.at > to ? null : of(one);
    if (value === null) continue;
    const slot = Math.floor(one.at / step);
    const last = slots.at(-1);
    if (last?.slot === slot) (last.at += one.at), (last.sum += value), last.n++;
    else slots.push({ slot, at: one.at, sum: value, n: 1 });
  }
  return slots.map(({ at, sum, n }) => ({ at: at / n, value: sum / n }));
}
/** 隔得太久的地方断开：睡着了，或者 Atlas 没开。 */
export function pieces(points: Point[], gap: number): Point[][] {
  const out: Point[][] = [];
  points.forEach((point, i) => (i && point.at - points[i - 1]!.at <= gap ? out.at(-1)!.push(point) : out.push([point])));
  return out;
}
/** 离 `at` 最近的一次；差得超过 `gap` 就是那时没有记录。 */
export function nearest<T extends { at: number }>(list: T[], at: number, gap: number): T | null {
  let best: T | null = null;
  for (const one of list) if (!best || Math.abs(one.at - at) < Math.abs(best.at - at)) best = one;
  return best && Math.abs(best.at - at) <= gap ? best : null;
}
/** 图最上面标多少：1、2、5 开头的整数。 */
export function roundTop(most: number): number {
  const power = 10 ** Math.floor(Math.log10(Math.max(most, 1)));
  return [1, 2, 5, 10].find((n) => n * power >= most)! * power;
}
