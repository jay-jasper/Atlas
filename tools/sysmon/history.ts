// 每分钟记一条，留 24 小时；一直越过用户设的线才算数。
export interface Memory {
  used: number;
  all: number;
  compressed: number;
  swap: number;
  /** 系统说的内存压力：1 正常，2 有点紧，4 很紧。 */
  pressure: number;
}
/** 没有电池的电脑没有这一样。 */
export interface Battery {
  level?: number;
  cycles: number;
  /** 设计能用多少次。 */
  most?: number;
  heat?: number;
  /** 正的是充进去，负的是用掉。 */
  watts: number;
  /** 现在充满和新的时候各能装多少 mAh。 */
  full?: number;
  first?: number;
  /** 充电器多少瓦。 */
  adapter?: number;
  plugged: boolean;
  charging: boolean;
  /** 还要几分钟充满或用完。 */
  left?: number;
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
  /** 处理器最热的一处，摄氏度。 */
  heat: number | null;
  /** 整机多少瓦。 */
  power: number | null;
  battery?: Battery | null;
  /** 内网地址和各硬盘，只有小窗开着时才读。 */
  address: string | null;
  disks: { name: string; free: number; size: number }[];
}
export type Timed = Sample & { at: number };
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
/** 用户设的线。0 和 `false` 是没设。 */
export interface Limits {
  cpu: number;
  memory: boolean;
  heat: number;
  /** 磁盘剩不到多少 GB。 */
  free: number;
  /** 电池多热算热，摄氏度。 */
  battery: number;
}
/** 哪几样越过线了。没设线的、没读到的都不算。 */
export const over = (s: Sample, limits: Limits): Record<keyof Limits, boolean> => ({
  cpu: limits.cpu > 0 && s.cpu > limits.cpu,
  memory: limits.memory && s.memory.pressure >= 4,
  heat: limits.heat > 0 && s.heat !== null && s.heat > limits.heat,
  free: limits.free > 0 && s.size > 0 && s.free < limits.free * 1e9,
  battery: limits.battery > 0 && (s.battery?.heat ?? 0) > limits.battery,
});
/** 连着几分钟都超过才提醒一次，降下来以后重新算。`calm` 是真的降下来了；在线上来回晃的不算，免得一遍遍提醒。 */
export function alarm() {
  let since: number | null = null;
  let told = false;
  return (over: boolean, minutes: number, now: number, calm = !over): boolean => {
    if (!over) {
      since = null;
      if (calm) told = false;
      return false;
    }
    since ??= now;
    if (told || now - since < minutes * 60_000) return false;
    told = true;
    return true;
  };
}

/** 上次提醒磁盘时剩多少、什么时候、说没说过“只剩一半”。存着，重开 Atlas 也不会又说一遍。 */
export interface DiskTold {
  at: number;
  free: number;
  half: boolean;
}
export const AGAIN = 6 * 60 * 60_000;
/** 磁盘该不该说：刚跌破线说一次；跌破一半马上再说；还在变少的，最多六小时再说一次。回升一成才算腾出来了，重新算。 */
export function diskTell(old: DiskTold | null, free: number, line: number, now: number): { told: DiskTold | null; tell: "low" | "half" | "less" | null } {
  if (line <= 0 || free > line * 1.1) return { told: null, tell: null };
  if (free >= line) return { told: old, tell: null };
  const half = free < line / 2;
  const say = (tell: "low" | "half" | "less") => ({ told: { at: now, free, half: half || old?.half === true }, tell });
  if (!old) return say(half ? "half" : "low");
  if (half && !old.half) return say("half");
  // 差一点点的是正常起伏，少了线的百分之二才算还在变少
  return now - old.at >= AGAIN && free < old.free - line * 0.02 ? say("less") : { told: old, tell: null };
}

/** 最近的几次按时间分成 `count` 格，每格取平均。取得慢时有的格是空的，接着用前一格；断开太久才是 `null`。 */
export function cells(list: Timed[], of: (s: Timed) => number | null, count: number, width: number): (number | null)[] {
  const end = Math.floor((list.at(-1)?.at ?? 0) / width);
  const sums = Array.from({ length: count }, () => ({ sum: 0, n: 0 }));
  for (let i = list.length - 1; i >= 0; i--) {
    const slot = sums[count - 1 - (end - Math.floor(list[i]!.at / width))];
    if (!slot) break;
    const value = of(list[i]!);
    if (value !== null) (slot.sum += value), slot.n++;
  }
  let last: number | null = null;
  let age = 0;
  return sums.map(({ sum, n }) => {
    if (n) [last, age] = [sum / n, 0];
    else if (++age * width > 25_000) last = null;
    return last;
  });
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
