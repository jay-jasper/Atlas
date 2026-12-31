import { expect, test } from "nsh/test";
import { type Clock, fresh, left, type Rules, tick } from "./clock";

const RULES: Rules = { on: true, every: 1500, length: 20, focusing: false };
const no = async () => false;
/** 每 10 秒看一次，走到 `to`。返回最后一次说的。 */
async function run(clock: Clock, to: number, { rules = RULES, idle = 0, busy = no } = {}) {
  let said: string | undefined;
  while (clock.last < to && !said) said = await tick(clock, rules, clock.last + 10, idle, busy);
  return said;
}
test("用够了先预告 20 秒，再歇，歇够了就停", async () => {
  const clock = fresh(0);
  await run(clock, 1490);
  expect([clock.warned, left(clock, RULES)]).toEqual([undefined, 0]);
  expect(await run(clock, 9999)).toBe("rest");
  expect([clock.warned, clock.last]).toEqual([1500, 1520]);
  clock.resting = clock.last;
  expect(await run(clock, 9999)).toBe("over");
  expect(clock.last).toBe(1540);
});
test("离开两分钟、电脑睡过，都从头算", async () => {
  const clock = fresh(0);
  await run(clock, 600);
  await run(clock, 610, { idle: 121 });
  expect(clock.worked).toBe(0);
  await run(clock, 700);
  await tick(clock, RULES, 1000, 0, no);
  expect(clock.worked).toBe(0);
});
test("一分钟没动就不接着算", async () => {
  const clock = fresh(0);
  await run(clock, 100);
  await run(clock, 200, { idle: 70 });
  expect(clock.worked).toBe(100);
});
test("开会、专注时不打断，预告到一半开始开会也收回", async () => {
  const clock = fresh(0);
  expect(await run(clock, 1600, { busy: async () => true })).toBe(undefined);
  expect(clock.warned).toBe(undefined);
  await run(clock, 1700, { rules: { ...RULES, focusing: true } });
  expect(clock.warned).toBe(undefined);
  const late = { ...fresh(0), worked: 1500, warned: 0 };
  await tick(late, RULES, 5, 0, async () => true);
  expect([late.warned, late.worked]).toEqual([undefined, 1440]);
});
test("没到时间就不去问忙不忙", async () => {
  let asked = 0;
  await run(fresh(0), 1400, { busy: async () => (asked++, false) });
  expect(asked).toBe(0);
});
