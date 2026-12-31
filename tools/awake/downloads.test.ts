import { expect, test } from "nsh/test";
import { type Mark, unfinished, Waiting } from "./downloads";

const NOW = 1e9;
const all = (marks: Record<string, [size: number, ago: number]>) => new Map<string, Mark>(Object.entries(marks).map(([name, [size, ago]]) => [name, { size, changed: NOW - ago }]));
const old: [number, number] = [1, 9_999_000];

test("只认没下完的后缀", () => {
  expect(unfinished("a.zip.crdownload") && unfinished("b.Download")).toBe(true);
  expect(unfinished("a.zip") || unfinished("part")).toBe(false);
});
test("很久以前丢下的不等，下完再等一下", () => {
  expect(new Waiting(all({ "old.part": old }), NOW).none).toBe(true);
  const one = new Waiting(all({ "a.part": [1, 1000], "old.part": old }), NOW);
  expect(one.next(all({ "a.part": [2, 0], "old.part": old }), NOW + 5000)).toBe(null);
  expect(one.next(all({ "old.part": old }), NOW + 10_000)).toBe(null);
  // 接着下一个
  expect(one.next(all({ "b.part": [1, 0] }), NOW + 15_000)).toBe(null);
  expect(one.next(new Map(), NOW + 40_000)).toBe(null);
  expect(one.next(new Map(), NOW + 61_000)).toBe("downloaded");
});
test("十分钟没动静就算停住了", () => {
  const two = new Waiting(all({ "a.part": [1, 1000] }), NOW);
  expect(two.next(all({ "a.part": [1, 1000] }), NOW + 599_000)).toBe(null);
  expect(two.next(all({ "a.part": [1, 1000] }), NOW + 601_000)).toBe("stalled");
});
