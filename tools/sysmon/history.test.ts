import { expect, test } from "nsh/test";
import { sizeText } from "../shared/units";
import { alarm, averager, cells, curve, DAY, type DiskTold, diskTell, nearest, over, pieces, roundTop, type Sample, slots } from "./history";

const sample = (cpu: number): Sample => ({ cpu, cores: [], gpu: null, memory: { used: 5, all: 10, compressed: 0, swap: 0, pressure: 1 }, read: 0, write: 0, down: cpu * 2, up: 0, free: 0, size: 0, fans: [], heat: null, power: null, address: null, disks: [] });

test("合成每分钟", () => {
  const add = averager();
  expect(add(sample(10), 60_000)).toBe(null);
  expect(add(sample(30), 90_000)).toBe(null);
  expect(add(sample(50), 120_000)).toEqual({ at: 1, cpu: 20, memory: 50, down: 40, up: 0 });
});
test("没记录的不当成 0", () => {
  const now = 10_000 * 60_000;
  const all = slots([{ at: 10_000, cpu: 7, memory: 0, down: 0, up: 0 }, { at: 10_000 - DAY + 1, cpu: 3, memory: 0, down: 0, up: 0 }, { at: 1, cpu: 99, memory: 0, down: 0, up: 0 }], (m) => m.cpu, now, 24);
  expect([all[0], all[1], all.at(-1), all.length]).toEqual([3, null, 7, 24]);
});
test("一直超过才提醒，只提醒一次", () => {
  const check = alarm();
  expect([0, 4, 5, 6].map((m) => check(true, 5, m * 60_000))).toEqual([false, false, true, false]);
  check(false, 5, 7 * 60_000);
  expect([8, 13].map((m) => check(true, 5, m * 60_000))).toEqual([false, true]);
});
test("在线上来回晃，不一遍遍提醒", () => {
  const check = alarm();
  expect(check(true, 0, 0)).toBe(true);
  expect([check(false, 0, 1, false), check(true, 0, 2, false)]).toEqual([false, false]);
  check(false, 0, 3, true);
  expect(check(true, 0, 4)).toBe(true);
});
test("越线：没设的、没读到的不算，磁盘是低于才算", () => {
  const none = { cpu: 0, memory: false, heat: 0, free: 0, battery: 0 };
  const hot = { ...sample(90), heat: 97, free: 19e9, size: 500e9, memory: { ...sample(0).memory, pressure: 4 } };
  expect(over(hot, none)).toEqual({ cpu: false, memory: false, heat: false, free: false, battery: false });
  expect(over(hot, { cpu: 80, memory: true, heat: 95, free: 20, battery: 0 })).toEqual({ cpu: true, memory: true, heat: true, free: true, battery: false });
  expect(over(sample(80), { cpu: 80, memory: true, heat: 95, free: 20, battery: 0 })).toEqual({ cpu: false, memory: false, heat: false, free: false, battery: false });
});
test("分格：取得慢时接着用前一格，断开太久就空着", () => {
  const list = [0, 10_000, 60_000].map((at) => ({ ...sample(at / 1000), at }));
  expect(cells(list, (s) => s.cpu, 13, 5000)).toEqual([0, 0, 10, 10, 10, 10, 10, 10, null, null, null, null, 60]);
  expect(cells([], (s) => s.cpu, 2, 5000)).toEqual([null, null]);
});
test("大小", () => {
  expect([0, 999, 1000, 1500, 112_626_192_384, 5_600_000_000].map((n) => sizeText(n))).toEqual(["0 B", "999 B", "1 KB", "1.5 KB", "113 GB", "5.60 GB"]);
  expect(sizeText(38654705664, 1024)).toBe("36 GB");
});
test("画曲线：太密的合成一点，隔太久的断开，没记录的不猜", () => {
  const list = [0, 1, 2, 3, 30, 31].map((at) => ({ at: at * 1000, value: at }));
  const line = curve(list, (one) => one.value, 0, 40_000, 20);
  expect(line).toEqual([{ at: 500, value: 0.5 }, { at: 2500, value: 2.5 }, { at: 30_500, value: 30.5 }]);
  expect(curve(list, (one) => one.value, 2000, 3000, 20).map((p) => p.value)).toEqual([2, 3]);
  expect(pieces(line, 10_000).map((run) => run.length)).toEqual([2, 1]);
  expect(pieces([], 10)).toEqual([]);
  expect([nearest(list, 29_000, 5000)?.at, nearest(list, 15_000, 5000), nearest([], 0, 5)]).toEqual([30_000, null, null]);
  expect([0, 1, 12, 50, 51, 7_300_000].map(roundTop)).toEqual([1, 1, 20, 50, 100, 10_000_000]);
});

test("磁盘：跌破说一次；还在变少最多六小时一次；跌破一半马上说；回升一成重新算", () => {
  const H = 60 * 60_000;
  let told: DiskTold | null = null;
  const at = (hours: number, gb: number) => { const next = diskTell(told, gb * 1e9, 20e9, hours * H); told = next.told; return next.tell; };
  expect([at(0, 25), at(1, 19), at(2, 17), at(6.9, 15), at(7, 14)]).toEqual([null, "low", null, null, "less"]);
  expect([at(8, 9.9), at(9, 8), at(13.9, 7), at(14, 7)]).toEqual(["half", null, null, "less"]);
  // 没再变少就不说；在线上晃一下不算腾出来
  expect([at(30, 7), at(31, 21), at(32, 6.9), at(33, 23), at(34, 19)]).toEqual([null, null, null, null, "low"]);
  told = null;
  expect([at(0, 5), at(1, 4), at(2, 30), diskTell(null, 1, 0, 0).tell]).toEqual(["half", null, null, null]);
});
test("电池太热：没设线、没有电池都不算", () => {
  const limits = { cpu: 0, memory: false, heat: 0, free: 0, battery: 40 };
  const pack = { cycles: 1, watts: 0, plugged: true, charging: true };
  expect([over({ ...sample(0), battery: { ...pack, heat: 41 } }, limits).battery, over({ ...sample(0), battery: { ...pack, heat: 41 } }, { ...limits, battery: 0 }).battery, over(sample(0), limits).battery]).toEqual([true, false, false]);
});
