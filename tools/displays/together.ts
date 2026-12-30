// 几块屏一起调：总的滑块走到哪，每块该是多少。只管算，不碰显示器。

/** 滑块的两头：最亮的那块也到底、最暗的那块也到顶，才算到头，所以每块都走得完全程。 */
const ends = (lights: number[]) => {
  const middle = lights.reduce((sum, one) => sum + one, 0) / lights.length;
  const gaps = lights.map((one) => one - middle);
  return { middle, gaps, low: -Math.max(...gaps), high: 1 - Math.min(...gaps) };
};
/** 这几块现在的样子，总的滑块该在哪。0 到 1。 */
export const place = (lights: number[]): number => {
  const { middle, low, high } = ends(lights);
  return (middle - low) / (high - low);
};
/** 滑块走到 `at`，每块该是多少。彼此差多少不变；先到头的停在头上等别的。 */
export const spread = (lights: number[], at: number): number[] => {
  const { gaps, low, high } = ends(lights);
  const middle = low + at * (high - low);
  return gaps.map((gap) => Math.min(Math.max(middle + gap, 0), 1));
};

export interface Part {
  key: string;
  light: number;
  /** 这块最低能到多少。 */
  bottom: number;
}
/** 从哪几块的什么样子出发，走到了哪，那时各是多少。 */
export interface Trip {
  from: Part[];
  at: number;
  out: Record<string, number>;
}
/** 还是上次调完的样子，就接着上次的差距算：都推到头再拉回来，差距还在。单独调过、少了一块、多了一块，就从现在重新算。 */
const going = (trip: Trip | null, now: Part[]): Trip | null =>
  trip && trip.from.length === now.length && now.every((one) => Math.abs((trip.out[one.key] ?? 9) - one.light) < 0.015) ? trip : null;
export const where = (trip: Trip | null, now: Part[]): number => going(trip, now)?.at ?? place(now.map((one) => one.light));
export function move(trip: Trip | null, now: Part[], at: number): Trip {
  const from = going(trip, now)?.from ?? now;
  const next = spread(from.map((one) => one.light), at);
  return { from, at, out: Object.fromEntries(from.map((one, n) => [one.key, Math.max(next[n]!, one.bottom)])) };
}
