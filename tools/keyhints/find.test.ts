import { expect, test } from "nsh/test";
import type { AppMenuItem } from "atlas-sdk";
import { find } from "../shared/menus";
import { clashing } from "./clash";

const item = (titles: string[], said: string[], keys = "⌘A") => ({ pid: 1, path: titles.join(), titles, find: said, keys, on: true, checked: false }) as AppMenuItem;
const all = [
  item(["文件", "新建窗口"], ["文件\nwenjian\nwj", "新建窗口\nxinjianchuangkou\nxjck"], "⌘N"),
  item(["编辑", "重做"], ["编辑\nbianji\nbj", "重做\nchongzuo\ncz"], "⇧⌘Z"),
  item(["View", "xj Mode"], ["view\nview\nv", "xj mode\nxjmode\nxm"], "⌘N"),
];
const names = (text: string) => find(all, text).map((one) => one.titles.at(-1));
test("拼音、首字母找得到，原文对上的排前面", () => {
  expect([names("chongzuo"), names("cz"), names("xinjian"), names("wj xj"), names("xj")]).toEqual([["重做"], ["重做"], ["新建窗口"], ["新建窗口"], ["xj Mode", "新建窗口"]]);
  expect(names("没有")).toEqual([]);
  expect(find([{ titles: ["文件", "新建"] }], "新").length).toBe(1);
  expect(find([{ titles: ["文件", "新建"] }], "xj").length).toBe(0);
});
test("重复的键", () => {
  expect(clashing(all).map((one) => one.keys)).toEqual(["⌘N", "⌘N"]);
  expect(clashing([all[0]!, all[1]!])).toEqual([]);
});
