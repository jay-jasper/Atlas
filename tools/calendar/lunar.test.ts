import { expect, test } from "nsh/test";
import { holidays, parse, unpack } from "./holidays";
import { lunarOf, moon, term } from "./lunar";

test("农历：节日、除夕、闰月、月头写月份；太早太晚的不乱写", () => {
  expect([[2026, 2, 17], [2026, 2, 16], [2025, 7, 25], [2026, 9, 25], [2026, 12, 25]].map(([y, m, d]) => moon(y!, m!, d!)!.full)).toEqual(["正月初一 春节", "腊月廿九 除夕", "闰六月初一", "八月十五 中秋", "冬月十七"]);
  expect([moon(2025, 7, 25)!.short, moon(2026, 12, 25)!.short, moon(2026, 2, 17)!.short]).toEqual(["闰六月", "十七", "春节"]);
  // 闰冬月，月份难排的一年
  expect([lunarOf(2033, 12, 21), lunarOf(2033, 12, 22), lunarOf(2034, 2, 19)]).toEqual([{ month: 11, day: 30, leap: false }, { month: 11, day: 1, leap: true }, { month: 1, day: 1, leap: false }]);
  expect([moon(1800, 1, 1), moon(2300, 1, 1), moon(2026, 13, 1)?.full]).toEqual([null, null, moon(2027, 1, 1)!.full]);
});
test("节气", () => {
  expect([[2026, 2, 4], [2026, 4, 5], [2026, 6, 21], [2026, 12, 22], [2027, 1, 5], [2026, 2, 5]].map(([y, m, d]) => term(y!, m!, d!))).toEqual(["立春", "清明", "夏至", "冬至", "小寒", undefined]);
});
test("放假：随包带的两年；下载来的坏文件不要，好的才收", () => {
  const mark = (year: number, day: string) => { const one = holidays(year)[day]; return one ? `${one.off ? "休" : "班"}${one.name}` : "-"; };
  expect([Object.keys(holidays(2026)).length, Object.keys(holidays(2027)).length, Object.keys(holidays(2030)).length]).toEqual([39, 34, 0]);
  expect([mark(2026, "2026-01-01"), mark(2027, "2027-02-06"), mark(2027, "2027-02-14"), mark(2027, "2027-02-15")]).toEqual(["休元旦", "休春节", "班春节", "-"]);
  expect(Object.keys(unpack(2026, "0227-0301休试试"))).toEqual(["2026-02-27", "2026-02-28", "2026-03-01"]);
  expect(["[]", '{"year":2026,"days":[]}', '{"year":2025,"days":[{"date":"2025-01-01","isOffDay":true}]}', "<html>"].map((text) => parse(text, 2026))).toEqual([null, null, null, null]);
  expect(parse('{"year":2026,"days":[{"date":"2026-01-01","isOffDay":true,"name":"元旦"}]}', 2026)).toEqual({ "2026-01-01": { off: true, name: "元旦" } });
});
