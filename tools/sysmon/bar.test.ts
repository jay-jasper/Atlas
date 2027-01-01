import { expect, test } from "nsh/test";
import { type Piece, partOf, planOf, readPieces, said, short, STANDARD, state } from "./bar";
import type { Timed } from "./history";

const G = 1024 ** 3;
const sample = (more: Partial<Timed> = {}): Timed => ({ at: 1000, cpu: 0, cores: [], gpu: 0, memory: { used: 0, all: 36 * G, compressed: 0, swap: 0, pressure: 1 }, read: 0, write: 0, down: 0, up: 0, free: 1e9, size: 5e12, fans: [0], heat: 20, power: 0, address: null, disks: [], ...more });
const none = { cpu: 0, memory: false, heat: 0, free: 0, battery: 0 };
const pack = { level: 82, cycles: 1, watts: -9, plugged: false, charging: false };
/** 大概多宽：等宽数字算 1，点和空格窄，M 和 W 最宽。 */
const wide = (text: string) => [...text].reduce((sum, c) => sum + (c === "." || c === " " ? 0.45 : /[MW]/.test(c) ? 1.4 : 1), 0);

test("写成什么都不比留的地方宽", () => {
  const numbers = [0, 9.4, 99.6, 100];
  const bytes = Array.from({ length: 120 }, (_, i) => 1.27 ** i).filter((n) => n < 5e12);
  const all: [Piece, Partial<Timed>[]][] = [
    ["cpu.text", numbers.map((cpu) => ({ cpu }))], ["gpu.text", numbers.map((gpu) => ({ gpu }))], ["heat.text", [9, 68.4, 109.6].map((heat) => ({ heat }))], ["power.text", [0.2, 23, 199.7].map((power) => ({ power }))],
    ["battery.text", [0, 9, 100].map((level) => ({ battery: { ...pack, level } }))], ["left.text", [1, 59, 60, 1439].map((left) => ({ battery: { ...pack, left } }))],
    ["fan.text", [[0], [1958, 7200]].map((fans) => ({ fans }))], ["memory.text", [0, 9.96, 36, 99.96, 128, 512].map((n) => ({ memory: { ...sample().memory, used: n * G } }))],
    ["network.lines", bytes.map((n) => ({ up: n, down: n }))], ["disk.lines", bytes.map((n) => ({ read: n, write: n }))], ["free.text", bytes.map((free) => ({ free }))],
  ];
  for (const [piece, given] of all) for (const more of given) {
    const part = partOf(piece, [sample(more)], none) as { text?: string; lines?: string[]; wide: string };
    for (const line of part.lines ?? [part.text!]) expect([piece, line, wide(line) <= wide(part.wide)]).toEqual([piece, line, true]);
  }
});
test("网速的短写法", () => {
  expect([0, 499, 12_345, 999_499, 999_500, 3_440_000, 9_960_000, 88_000_000, 999_600_000, 1.2e12].map(short)).toEqual(["0 K", "0 K", "12 K", "999 K", "1.0 M", "3.4 M", "10 M", "88 M", "1.0 G", "1.2 T"]);
});
test("只有越线的那样变红；读不到的不放", () => {
  const live = [sample({ cpu: 91, heat: 60, power: null })];
  const limits = { ...none, cpu: 80, heat: 95 };
  expect((["cpu.meter", "cpu.text", "heat.text", "network.lines"] as const).map((piece) => Boolean(partOf(piece, live, limits)?.alert))).toEqual([true, true, false, false]);
  expect([partOf("power.text", live, limits), partOf("cpu.text", [], limits)]).toEqual([null, null]);
});
test("电池：没有电池、系统还没算出时间的不放；充电时说多久充满", () => {
  const part = (piece: Piece, battery: Timed["battery"]) => partOf(piece, [sample({ battery })], none);
  expect([part("battery.text", null), part("left.text", pack), part("left.text", { ...pack, left: 65 })]).toEqual([null, null, { text: "1:05", wide: "88:88", alert: false }]);
  expect([state({ ...pack, left: 245 }), state({ ...pack, charging: true, plugged: true, left: 30 }), state({ ...pack, plugged: true }), said("battery", sample({ battery: pack }))]).toEqual(["剩余 4 小时 5 分", "30 分钟后充满", "已接通电源，未在充电", "电量 82%"]);
});
test("存的里面认不得的、重复的、放不下的去掉", () => {
  expect(readPieces("cpu.text x.y cpu.lines cpu.text free.text")).toEqual(["cpu.text", "free.text"]);
  expect(readPieces("cpu.meter cpu.text cpu.graph gpu.meter gpu.text gpu.graph free.text").length).toBe(6);
  expect([readPieces(undefined).join(" "), readPieces("")]).toEqual([STANDARD, []]);
});
test("多勤快：只取要显示的", () => {
  const shut = { desk: 0, glance: 0, setup: 0, list: 0 };
  expect(planOf(shut, [], false)).toEqual({ every: 10, slow: { gpu: 60, battery: 60 }, list: 0 });
  expect(planOf(shut, readPieces(STANDARD), true)).toEqual({ every: 2, slow: { gpu: 60, battery: 60, heat: 60 }, list: 0 });
  expect(planOf(shut, ["fan.text", "gpu.graph", "left.text"], false).slow).toEqual({ gpu: 5, fans: 5, battery: 30 });
  expect(planOf({ ...shut, glance: 1, list: 1 }, ["heat.text"], false)).toEqual({ every: 1, slow: { gpu: 2, heat: 2, power: 2, fans: 2, address: 10, disks: 60, battery: 5 }, list: 3 });
  expect(planOf({ ...shut, desk: 1, glance: 1 }, [], false).slow.heat).toBe(1);
});
