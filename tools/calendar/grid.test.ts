import { expect, test } from "nsh/test";
import { bars, blocks, endAt, shift, stretch, under, weekOf, weeksOf } from "./grid";

const at = (day: number, hour = 0, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
const make = (name: string, start: number, end: number, allDay = false) => ({ name, start, end, allDay });
test("一周从系统定的那天开始，一个月补成整周", () => {
  expect(new Date(weekOf(at(30, 15), 2)[0]!).getDate()).toBe(28);
  expect(new Date(weekOf(at(30), 1)[0]!).getDate()).toBe(27);
  expect(weeksOf(at(15), 2).map((w) => new Date(w[0]!).getDate())).toEqual([30, 7, 14, 21, 28]);
  expect(weeksOf(new Date(2027, 1, 10).getTime(), 2)).toHaveLength(4);
});
test("撞上的并排，挨着的不算撞", () => {
  const got = blocks([make("a", at(28, 9), at(28, 11)), make("b", at(28, 10), at(28, 12)), make("c", at(28, 11), at(28, 12)), make("d", at(28, 12), at(28, 13)), make("短", at(28, 14), at(28, 14, 5))], at(28));
  expect(got.map((b) => [b.item.name, b.lane, b.lanes])).toEqual([["a", 0, 2], ["b", 1, 2], ["c", 0, 2], ["d", 0, 1], ["短", 0, 1]]);
  expect(got.at(-1)!.bottom - got.at(-1)!.top).toBe(25);
});
test("过夜的两天都有，各画自己那段", () => {
  const night = [make("夜班", at(28, 22), at(29, 6))];
  expect(blocks(night, at(28)).map((b) => [b.top, b.bottom])).toEqual([[1320, 1440]]);
  expect(blocks(night, at(29)).map((b) => [b.top, b.bottom])).toEqual([[0, 360]]);
  expect(blocks(night, at(30))).toEqual([]);
});
test("全天的排成横条，格子里的填空出来的行", () => {
  const days = weekOf(at(28), 2);
  const items = [make("出差", at(29), at(31, 23, 59), true), make("生日", at(28), at(28), true), make("假", at(30), at(30, 23, 59), true), make("会", at(30, 9), at(30, 10)), make("饭", at(31, 12), at(31, 13)), make("旧", at(20), at(20, 23, 59), true)];
  const long = bars(items, days);
  expect(long.map((b) => [b.item.name, b.from, b.to, b.lane])).toEqual([["生日", 0, 1, 0], ["出差", 1, 4, 0], ["假", 2, 3, 1]]);
  expect(under(items, days[2]!, 2, long).map((u) => [u.item.name, u.lane])).toEqual([["会", 2]]);
  expect(under(items, days[3]!, 3, long).map((u) => [u.item.name, u.lane])).toEqual([["饭", 1]]);
});
test("改结束的钟点", () => {
  expect(endAt(at(28, 9), at(28, 10), 11 * 60)).toBe(at(28, 11));
  expect(endAt(at(28, 23), at(28, 23, 30), 60)).toBe(at(29, 1));
  expect(endAt(at(28, 23), at(29, 1), 23 * 60 + 30)).toBe(at(28, 23, 30));
});
test("拖动落在整刻钟，长短不变，不出当天", () => {
  const e = make("会", at(28, 9, 10), at(28, 10, 10));
  const span = (s: { start: number; end: number }) => [s.start, s.end];
  expect(span(shift(e, 1, 20))).toEqual([at(29, 9, 30), at(29, 10, 30)]);
  expect(span(shift(e, 2, 0))).toEqual([at(30, 9, 10), at(30, 10, 10)]);
  expect(span(shift(e, 0, 5000))).toEqual([at(28, 23, 45), at(29, 0, 45)]);
  expect(span(shift(make("假", at(28), at(29, 23, 59), true), -1, 90))).toEqual([at(27), at(28, 23, 59)]);
  expect(span(stretch(e, 22))).toEqual([at(28, 9, 10), at(28, 10, 30)]);
  expect(span(stretch(e, -500))).toEqual([at(28, 9, 10), at(28, 9, 25)]);
  expect(stretch(e, 5000).end).toBe(at(29));
  expect(stretch(make("夜班", at(28, 22), at(29, 6)), 30).end).toBe(at(29, 6));
});
