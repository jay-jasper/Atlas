import { expect, test } from "nsh/test";
import { merge, type Process, sorted } from "./processes";

const one = (pid: number, name: string, cpu: number, memory: number, app = 0): Process => ({ pid, started: `s${pid}`, cpu, memory, mine: true, name, app, write: 0 });
const browser = { pid: 10, started: "s10", mine: true, name: "浏览器", icon: "b" };

test("一个应用的进程合成一行，别的各是各的", () => {
  const rows = merge([one(10, "main", 5, 100, 10), one(1, "clockd", 9, 10), one(11, "page", 30, 400, 10), one(2, "clockd", 1, 10)], [browser], { b: "图" });
  expect(rows.map((r) => [r.name, r.pid, r.app, r.count, r.cpu, r.memory, r.icon])).toEqual([["浏览器", 10, true, 2, 35, 500, "图"], ["clockd", 1, false, 1, 9, 10, ""], ["clockd", 2, false, 1, 1, 10, ""]]);
  expect(rows[0]!.parts.map((p) => p.name)).toEqual(["page", "main"]);
  expect(sorted(rows, false).map((r) => r.pid)).toEqual([10, 1, 2]);
});
test("应用刚退、只剩它的进程时，不算成应用", () => {
  expect(merge([one(11, "page", 3, 4, 10)], []).map((r) => [r.name, r.pid, r.app])).toEqual([["page", 11, false]]);
});
test("结束整个应用时，对的是应用自己，不是最忙的那个进程", () => {
  const [row] = merge([one(11, "page", 30, 4, 10), one(10, "main", 0, 4, 10)], [browser]);
  expect([row!.pid, row!.started]).toEqual([10, "s10"]);
});
