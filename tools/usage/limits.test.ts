import { expect, test } from "nsh/test";
import { alerts, left, level, type Limit, over, pace, parts } from "./limits";

const H = 3_600_000;
const T = 1_000 * H;
/** 5 小时的，过了 `gone` 小时。 */
const five = (used: number, gone: number, more: Partial<Limit> = {}): Limit => ({ who: "Claude", used, minutes: 300, resets: T + (5 - gone) * H, at: T, ...more });

test("照这样撑不撑得到", () => {
  expect(pace(five(30, 2.5), T)).toBe("lasts");
  expect(pace(five(50, 2.5), T)).toBe("lasts");
  expect(pace(five(80, 2), T)).toBe(T + H / 2);
  expect(pace(five(0, 2), T)).toBe("lasts");
  expect(pace(five(5, 0.1), T)).toBe(null); // 才开始
  expect(pace(five(100, 2), T)).toBe(null);
  expect(pace(five(80, 2, { resets: 0 }), T)).toBe(null);
  // 旧数：按那时的速度算，早该用完的不乱说
  expect(pace(five(80, 2), T + H / 4)).toBe(T + H / 2);
  expect(pace(five(80, 2), T + H)).toBe(null);
  expect(pace(five(30, 2), T + 4 * H)).toBe(null);
});
test("剩 20% 只说一次，重置后重新算", () => {
  const first = alerts([five(79, 2), five(80, 2, { who: "Codex" })], {}, T);
  expect(first.tell.map((l) => l.who)).toEqual(["Codex"]);
  expect(alerts([five(95, 2, { who: "Codex", resets: T + 3 * H + 5000 })], first.said, T).tell).toEqual([]);
  const later = T + 4 * H;
  const next = five(85, 1, { who: "Codex", at: later, resets: later + 4 * H });
  expect(alerts([next], first.said, later).tell).toEqual([next]);
  // 5 小时和 7 天各说各的
  expect(alerts([five(80, 2, { who: "Codex", minutes: 10_080 })], first.said, T).tell.length).toBe(1);
  // 过了重置时间的旧数不说
  expect(alerts([five(90, 2)], {}, T + 4 * H).tell).toEqual([]);
});
test("颜色和剩多少", () => {
  expect([69.9, 70, 89.9, 90, 100].map((used) => level(five(used, 1)))).toEqual(["fine", "low", "low", "last", "out"]);
  expect([left(five(61.6, 1)), left(five(120, 1))]).toEqual([38, 0]);
  expect(over(five(1, 1), T + 4 * H)).toBe(true);
});
test("还有多久", () => {
  expect(parts(130 * 60_000)).toEqual({ d: 0, h: 2, m: 10 });
  expect(parts(3 * 24 * H + 4 * H + 60_000)).toEqual({ d: 3, h: 4, m: 0 });
  expect(parts(1)).toEqual({ d: 0, h: 0, m: 1 });
});
