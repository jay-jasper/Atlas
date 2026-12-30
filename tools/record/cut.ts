// 时间轴上的算法。时间都是录像里的第几秒：留下的几段从左到右排着，中间空着的就是剪掉的。
export interface Part {
  from: number;
  to: number;
  /** 快放几倍。 */
  speed: number;
}
const LEAST = 0.1;
/** 去掉太碎的。 */
const tidy = (all: Part[]) => all.filter((p) => p.to - p.from >= LEAST - 0.001);

/** 这一刻在哪一段，剪掉的地方是 -1。 */
export const partAt = (all: Part[], t: number) => all.findIndex((p, n) => t >= p.from && (t < p.to || (n === all.length - 1 && t === p.to)));
/** 成片多长。 */
export const total = (all: Part[]) => all.reduce((sum, p) => sum + (p.to - p.from) / p.speed, 0);
/** 从这一刻剪成两段。太靠边剪不开。 */
export function split(all: Part[], t: number): Part[] | null {
  const n = partAt(all, t);
  const p = all[n];
  if (!p || t - p.from < LEAST || p.to - t < LEAST) return null;
  return [...all.slice(0, n), { ...p, to: t }, { ...p, from: t }, ...all.slice(n + 1)];
}
/** 这一段左边（或右边）剪到这一刻。 */
export function trim(all: Part[], t: number, side: "from" | "to"): Part[] | null {
  const n = partAt(all, t);
  const p = all[n];
  if (!p || (side === "from" ? p.to - t : t - p.from) < LEAST) return null;
  return all.map((one, i) => (i === n ? { ...one, [side]: t } : one));
}
/** 拖一段的边：不压到旁边的，不短过最短。 */
export function stretch(all: Part[], n: number, side: "from" | "to", t: number, length: number): Part[] {
  const p = all[n]!;
  const at = side === "from" ? Math.min(Math.max(t, all[n - 1]?.to ?? 0), p.to - LEAST) : Math.max(Math.min(t, all[n + 1]?.from ?? length), p.from + LEAST);
  return all.map((one, i) => (i === n ? { ...one, [side]: at } : one));
}
/** 剪掉的地方。`n` 是它后面那一段。 */
export function gaps(all: Part[], length: number): { from: number; to: number; n: number }[] {
  return [...all.map((p, n) => ({ from: all[n - 1]?.to ?? 0, to: p.from, n })), { from: all.at(-1)?.to ?? 0, to: length, n: all.length }].filter((g) => g.to - g.from > 0.02);
}
/** 把剪掉的放回来，接在旁边那段上；两边一样快就并成一段。 */
export function heal(all: Part[], gap: { from: number; to: number; n: number }): Part[] {
  const [before, after] = [all[gap.n - 1], all[gap.n]];
  if (!before) return all.map((p, i) => (i === 0 ? { ...p, from: gap.from } : p));
  if (after && before.speed === after.speed) return [...all.slice(0, gap.n - 1), { ...before, to: after.to }, ...all.slice(gap.n + 1)];
  return all.map((p, i) => (i === gap.n - 1 ? { ...p, to: gap.to } : p));
}
/** 从留下的里面挖掉这几块。全挖光了就不动。 */
export function carve(all: Part[], out: [number, number][]): Part[] {
  const left = tidy(out.reduce((parts, [a, b]) => parts.flatMap((p) => (b <= p.from || a >= p.to ? [p] : [{ ...p, to: Math.max(a, p.from) }, { ...p, from: Math.min(b, p.to) }])), all));
  return left.length ? left : all;
}

/** 时间轴上的一段：放大、遮住、藏起摄像头都是。 */
export interface Span {
  from: number;
  to: number;
}
export interface Zoom extends Span {
  x: number;
  y: number;
  scale: number;
}
const SHORTEST = 0.5;
/** 左右两边最近的，中间才能动。 */
const walls = (all: Span[], n: number, length: number): [number, number] => [all[n - 1]?.to ?? 0, all[n + 1]?.from ?? length];

/** 这一刻能放下多长的一段，最长三秒。已经在一段里，或者离下一段太近，就没有。 */
export function room(all: Span[], at: number, length: number): { from: number; to: number } | null {
  if (all.some((z) => at >= z.from && at < z.to)) return null;
  const end = Math.min(all.find((z) => z.from > at)?.from ?? length, length);
  const from = Math.min(at, Math.max(end - SHORTEST, all.findLast((z) => z.to <= at)?.to ?? 0));
  return end - from < SHORTEST - 0.001 ? null : { from, to: Math.min(from + 3, end) };
}
export function move<T extends Span>(all: T[], n: number, old: T, by: number, length: number): T {
  const [low, high] = walls(all, n, length);
  const long = old.to - old.from;
  const from = Math.max(low, Math.min(old.from + by, high - long));
  return { ...old, from, to: from + long };
}
export function resize<T extends Span>(all: T[], n: number, old: T, by: number, length: number, side: "from" | "to" = "to"): T {
  const [low, high] = walls(all, n, length);
  return side === "to" ? { ...old, to: Math.min(Math.max(old.to + by, old.from + SHORTEST), high) } : { ...old, from: Math.max(Math.min(old.from + by, old.to - SHORTEST), low) };
}
export const overlap = (a: Span, b: Span) => a.from < b.to && a.to > b.from;
/** 刻度隔几秒一个，字不挤在一起。 */
export const stepOf = (length: number, wide: number) => [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800].find((s) => (s / length) * wide >= 56) ?? 3600;
