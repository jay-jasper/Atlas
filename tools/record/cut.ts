// 时间轴上的算法：每段放大不能重叠，也不能出头。
export interface Zoom {
  from: number;
  to: number;
  x: number;
  y: number;
  scale: number;
}
const SHORTEST = 0.5;
/** 左右两边最近的，中间才能动。 */
const walls = (all: Zoom[], n: number, length: number): [number, number] => [all[n - 1]?.to ?? 0, all[n + 1]?.from ?? length];

/** 这一刻能放下多长的一段，最长三秒。已经在一段里，或者离下一段太近，就没有。 */
export function room(all: Zoom[], at: number, length: number): { from: number; to: number } | null {
  if (all.some((z) => at >= z.from && at < z.to)) return null;
  const end = Math.min(all.find((z) => z.from > at)?.from ?? length, length);
  const from = Math.min(at, Math.max(end - SHORTEST, all.findLast((z) => z.to <= at)?.to ?? 0));
  return end - from < SHORTEST - 0.001 ? null : { from, to: Math.min(from + 3, end) };
}
export function move(all: Zoom[], n: number, old: Zoom, by: number, length: number): Zoom {
  const [low, high] = walls(all, n, length);
  const long = old.to - old.from;
  const from = Math.max(low, Math.min(old.from + by, high - long));
  return { ...old, from, to: from + long };
}
export function resize(all: Zoom[], n: number, old: Zoom, by: number, length: number): Zoom {
  const [, high] = walls(all, n, length);
  return { ...old, to: Math.min(Math.max(old.to + by, old.from + SHORTEST), high) };
}
/** 刻度隔几秒一个，字不挤在一起。 */
export const stepOf = (length: number, wide: number) => [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800].find((s) => (s / length) * wide >= 56) ?? 3600;
