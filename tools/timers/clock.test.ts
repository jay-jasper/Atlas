import { expect, test } from "nsh/test";
import { begin, extend, look, next, pause, remaining, resume, spent } from "./clock";

const L = { work: 1_500_000, short: 300_000, long: 900_000, every: 4 };
test("暂停、延长、到点", () => {
  let c = begin("work", L, 0);
  c = pause(c, 60_000);
  expect(remaining(c, 999_999_999)).toBe(1_440_000);
  c = resume(c, 100_000);
  expect(c.end).toBe(1_540_000);
  c = extend({ ...c, seen: 1_539_000 }, 300_000);
  expect(look(c, 1_540_000).over).toBe(false);
  expect([spent(c, 1_540_000), spent(c, 1_840_000)]).toEqual([1_500_000, 1_800_000]);
  expect(look({ ...c, seen: 1_839_500 }, 1_840_000).over).toBe(true);
});
test("睡着的时间不算", () => {
  const { clock, over } = look(begin("work", L, 0), 3_600_000);
  expect([over, remaining(clock, 3_600_000)]).toEqual([false, 1_500_000]);
});
test("四个以后长休息", () => {
  expect(next(begin("work", L, 0, 2), L)).toEqual({ phase: "short", round: 3 });
  expect(next(begin("work", L, 0, 3), L)).toEqual({ phase: "long", round: 4 });
  expect(next(begin("long", L, 0, 4), L)).toEqual({ phase: "work", round: 0 });
});
