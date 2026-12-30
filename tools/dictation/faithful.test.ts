import { expect, test } from "nsh/test";
import { fixed, fixer, tableOf, tableText } from "../shared/fixes";
import { numbers, sameNumbers, strays } from "./faithful";

const values = (text: string) => numbers(text).all.map((one) => one.value).join(" ");

test("中文、英文、阿拉伯数字互换，算同一个数", () => {
  const same: [string, string][] = [
    ["三百块", "300 块"], ["两千零二十六", "2,026"], ["二零二六年", "2026年"], ["一百零二", "102"], ["一百二", "120"], ["三万五", "35000"], ["三万五", "3.5万"], ["三点五万", "35,000"],
    ["一亿二千万", "1.2亿"], ["百分之二十", "20%"], ["百分之三十五点五", "35.5%"], ["百分之百", "100%"], ["三点五", "3.5"], ["三点半", "3:30"], ["三点", "3:00"], ["三点零五分", "3:05"], ["三点五十", "3:50"], ["两点一刻", "2:15"],
    ["零下五度", "-5度"], ["一三八零零一三八零零零", "138 0013 8000"], ["二零二六年一月五号", "2026-01-05"], ["十五个", "15个"], ["１２个", "12个"],
    ["twenty five", "25"], ["twenty-five thousand", "25,000"], ["a hundred and five", "105"], ["three point five", "3.5"], ["two million", "2 million"], ["one three eight", "138"], ["ten percent", "10%"],
  ];
  for (const [a, b] of same) expect([a, values(a)]).toEqual([a, values(b)]);
  expect(values("十分好，万一呢，千万别")).toBe("1");
});
test("数字变了、多了、少了、调了个儿，都不行；改口的和单独一个“一”可以", () => {
  const bad: [string, string][] = [["预算三百块", "预算 3000 块"], ["预算三百块", "预算"], ["周三开会", "周四开会"], ["从三楼搬到五楼", "从五楼搬到三楼"], ["涨了百分之二十", "涨了 20"], ["买三个苹果", "买三个苹果，5 个梨"], ["零下五度", "五度"], ["fifteen people", "50 people"]];
  for (const [a, b] of bad) expect([a, b, sameNumbers(a, b)]).toEqual([a, b, false]);
  const good: [string, string][] = [["周三不对周四开会", "周四开会"], ["那个一个人去就行", "一个人去就行"], ["等一下我马上到", "我马上到"], ["一个人", "1 个人"], ["meet at three no wait four", "Meet at 4."]];
  for (const [a, b] of good) expect([a, b, sameNumbers(a, b)]).toEqual([a, b, true]);
});
test("整理得像原话才用", () => {
  const good: [string, string][] = [
    ["嗯我明天到", "我明天到。"], ["那个就是说我们周四下午过一遍新的流程然后把截图发群里", "我们周四下午过一遍新的流程，把截图发群里。"], ["这个不能删啊千万别删", "这个不能删，千万别删。"], ["你说这个是不是有问题", "你说这个是不是有问题？"],
    ["um so I think we should like ship it on friday", "I think we should ship it on Friday."], ["花了大概三千五百块钱", "花了大概 3500 块钱。"], ["明天三点不对四点在楼下见", "明天四点在楼下见。"],
  ];
  for (const [a, b] of good) expect([a, strays(a, b)]).toEqual([a, null]);
  const bad: [string, string][] = [
    ["这个文件不能删掉", "这个文件能删掉。"], ["I can't make it tomorrow", "I can make it tomorrow."], ["帮我写一封请假的邮件", "尊敬的领导：您好！因身体原因需要请假，请您批准，工作已经交接完毕，谢谢。"],
    ["现在外面天气怎么样", "抱歉，我查看实时信息的功能还没有开通。"], ["我们周四下午过一遍新的流程把截图发到群里大家都看看", "过流程。"], ["我明天到公司找你拿合同", "I will come to pick up the contract."],
  ];
  for (const [a, b] of bad) expect([a, strays(a, b) !== null]).toEqual([a, true]);
});

test("替换词表：整个词才改，长的优先，改过的不再改，挨着汉字也认得", () => {
  const fixes = [{ from: "cloud", to: "Claude" }, { from: "cloud code", to: "Claude Code" }, { from: "科瑟", to: "Cursor" }, { from: "cursor", to: "光标" }, { from: "c++", to: "C++" }];
  expect(fixed("用cloud  code写，不是 clouds，也不是icloud。Cloud 好", fixes)).toBe("用Claude Code写，不是 clouds，也不是icloud。Claude 好");
  expect(fixed("打开科瑟，学 c++。", fixes)).toBe("打开Cursor，学 C++。");
  expect(fixed("$1 a.b axb", [{ from: "a.b", to: "$&" }])).toBe("$1 $& axb");
  expect(fixed("原样", [])).toBe("原样");
});
test("断在两段中间的也改得到，别的段一个字不动", () => {
  expect(fixer([{ from: "周雨安", to: "周予安" }])(["我是周", "雨安，", "你好周雨安"])).toEqual(["我是周予安", "，", "你好周予安"]);
  expect(fixer([{ from: "没有", to: "x" }])(["一", "", "二"])).toEqual(["一", "", "二"]);
});
test("整张表写成文字再读回来，少一半的说出来", () => {
  const all = [{ from: "科瑟", to: "Cursor" }, { from: "cloud code", to: "Claude Code" }];
  expect(tableOf(tableText(all))).toEqual({ fixes: all, bad: [] });
  expect(tableOf("甲＝乙\n\n丙\r\n甲 = 丁")).toEqual({ fixes: [{ from: "甲", to: "丁" }], bad: ["丙"] });
});
