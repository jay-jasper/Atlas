import { expect, test } from "nsh/test";
import type { Sample } from "./history";
import { blame, blamed, during, type Incident, merged, spotter } from "./incidents";
import type { Row } from "./rows";
import { judge, lasting, steady, words } from "./verdict";

const G = 1024 ** 3;
const s = (more: object = {}): Sample => ({ cpu: 20, cores: Array<number>(8).fill(20), gpu: null, memory: { used: 8 * G, all: 16 * G, compressed: 0, swap: 0, pressure: 1 }, read: 0, write: 0, down: 0, up: 0, free: 5e11, size: 1e12, fans: [], heat: 60, power: null, address: null, disks: [], ...more });
const row = (name: string, cpu: number, memory = G, write = 0): Row => ({ id: name, pid: 1, started: "1", name, app: true, count: 1, cpu, memory, write, mine: true, icon: "", face: name, parts: [] });
const none = { heat: 0, free: 0 };
const tight = { memory: { ...s().memory, pressure: 4 } };

test("先说最要紧的：内存、占满、太热、磁盘、没事", () => {
  const rows = [row("甲", 134), row("乙", 5, 9 * G)];
  const bad = { ...tight, heat: 105, free: 1e9 };
  expect([judge(s(bad), rows, none), judge(s({ heat: 105, free: 1e9 }), rows, none), judge(s({ heat: 105, free: 1e9 }), [row("乙", 5)], none), judge(s({ free: 1e9 }), [], none), judge(s(), [row("乙", 5)], none)].map((v) => `${v.kind} ${v.row?.name ?? ""}`)).toEqual(["memory 乙", "hog 甲", "heat 乙", "disk ", "fine 乙"]);
  expect(judge(s(), rows, none, (id) => id === "甲").kind).toBe("fine");
  // 核心多的电脑，一个核心不算拖慢
  expect(judge(s({ cores: Array<number>(16).fill(5) }), rows, none).kind).toBe("fine");
});
test("连着十秒才换话；没事时最忙的换人不算", () => {
  const say = steady();
  const [calm, hog] = [{ kind: "fine" as const, row: row("乙", 5) }, { kind: "hog" as const, row: row("甲", 134) }];
  expect([say(calm, 0), say(hog, 3000), say(calm, 6000), say(hog, 9000), say(hog, 18_000), say(hog, 19_000), say(calm, 25_000), say(calm, 35_000)].map((v) => v.kind)).toEqual(["fine", "fine", "fine", "fine", "fine", "hog", "hog", "fine"]);
});
test("说的那个退了，马上换话", () => {
  const say = steady();
  say({ kind: "hog", row: row("甲", 134) }, 0);
  expect(say({ kind: "fine" }, 1000, [row("乙", 1)]).kind).toBe("fine");
});
test("写成人话", () => {
  const at = 7 * 60_000;
  expect(words({ kind: "hog", row: row("甲", 134), since: 60_000 }, { ...s(), at })).toEqual({ bad: true, title: "甲 在拖慢电脑", note: "占用 1.3 个核心，已经 6 分钟" });
  expect(words({ kind: "fine", row: row("甲", 6), since: 0 }, { ...s(), at }).note).toBe("最忙的是 甲，占用一个核心的 6%");
  expect([lasting(59_000), lasting(65 * 60_000)]).toEqual(["", "，已经 1 小时 5 分"]);
});
test("出事：越线十秒才算，降下来半分钟才算过去，记最高的那次", () => {
  const spot = spotter();
  const limits = { cpu: 0, memory: false, heat: 0, free: 0, battery: 0 };
  const see = (t: number, cpu: number) => { const { begin, end } = spot.see({ ...s({ cpu }), at: t * 1000 }, limits); return [begin.length, end.length]; };
  expect([see(0, 80), see(5, 20), see(10, 80), see(19, 80), see(20, 95), see(30, 85), see(40, 10), see(50, 90), see(60, 10), see(80, 10), see(90, 10)]).toEqual([[0, 0], [0, 0], [0, 0], [0, 0], [1, 0], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0], [0, 1]]);
  expect(spot.open("cpu")).toBe(undefined);
});
test("该怪谁：处理器看占用，内存看大小，磁盘看写得多的；几次里留最高的", () => {
  const rows = [row("甲", 134, G), row("乙", 5, 9 * G), row("丙", 1, G, 5e7), row("丁", 2)];
  expect((["cpu", "memory", "disk"] as const).map((cause) => blame(cause, rows).map((one) => one.name).join(""))).toEqual(["甲乙丁", "乙甲丙", "丙"]);
  const both = merged("cpu", blame("cpu", rows), blame("cpu", [row("甲", 50), row("戊", 90)]));
  expect(both.map((one) => `${one.name}${one.cpu}`)).toEqual(["甲134", "戊90", "乙5"]);
  const one: Incident = { at: 100_000, until: 200_000, cause: "disk", value: 1, who: blame("disk", rows) };
  expect([blamed(one), blamed({ ...one, who: [] }), blamed(undefined)]).toEqual(["丙 写入 50 MB/s", "", ""]);
  expect([during([one], 90_000)?.at, during([one], 50_000), during([one], 216_000)]).toEqual([100_000, null, null]);
});
