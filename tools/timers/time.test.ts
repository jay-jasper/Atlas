import { expect, test } from "nsh/test";
import { readTime } from "./time";

const minutes = (text: string) => { const said = readTime(text); return said && [said.ms / 60_000, said.name]; };
test("认出多久和名字", () => {
  expect(minutes("25 分钟 泡面")).toEqual([25, "泡面"]);
  expect(minutes("泡面 3分钟后")).toEqual([3, "泡面"]);
  expect(minutes("1小时30分 复盘")).toEqual([90, "复盘"]);
  expect(minutes("1h30m tea")).toEqual([90, "tea"]);
  expect(minutes("tea in 90s")).toEqual([1.5, "tea"]);
  expect(minutes("1.5 小时")).toEqual([90, ""]);
  expect(minutes("5:30 茶")).toEqual([5.5, "茶"]);
  expect(minutes("10")).toEqual([10, ""]);
  expect(minutes("10 mins stretch")).toEqual([10, "stretch"]);
});
test("中文数字和半", () => {
  expect(minutes("半小时 开会")).toEqual([30, "开会"]);
  expect(minutes("半个小时")).toEqual([30, ""]);
  expect(minutes("一个半小时")).toEqual([90, ""]);
  expect(minutes("两分半")).toEqual([2.5, ""]);
  expect(minutes("十五分钟")).toEqual([15, ""]);
  expect(minutes("二十五分钟 面")).toEqual([25, "面"]);
  expect(minutes("一刻钟")).toEqual([15, ""]);
});
test("名字里的数不算，认不出就说认不出", () => {
  expect(minutes("3 分钟 跑 100m")).toEqual([3, "跑 100m"]);
  expect(minutes("5 三体")).toEqual([5, "三体"]);
  for (const text of ["", "泡面", "0", "0 分钟", "9999 小时", "3个苹果"]) expect(readTime(text)).toBe(null);
});
