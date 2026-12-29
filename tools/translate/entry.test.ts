import { expect, test } from "nsh/test";
import { gist, isWord, parse } from "./entry";

test("英汉词典", () => {
  const entry = parse("hello | BrE həˈləʊ, AmE həˈloʊ | A. exclamation ① (greeting) 你好 nǐ hǎo; ② (on phone) 喂 wèi B. noun 招呼 zhāohu ▸ say hello 打招呼");
  expect([entry.word, entry.sound]).toEqual(["hello", "BrE həˈləʊ, AmE həˈloʊ"]);
  expect(entry.lines).toEqual(["A. exclamation", "① (greeting) 你好 nǐ hǎo;", "② (on phone) 喂 wèi", "B. noun 招呼 zhāohu", "▸ say hello 打招呼"]);
  expect(gist(entry)).toBe("A. exclamation ① (greeting) 你好 nǐ hǎo;");
});

test("没有音标的", () => {
  expect(parse("苹果 píngguǒ 名 落叶乔木")).toEqual({ word: "苹果", sound: "", lines: ["píngguǒ 名 落叶乔木"] });
});

test("哪些当词查", () => {
  expect(["ambiguous", "give up", "l’école", "词典", "不约而同"].map(isWord)).toEqual([true, true, true, true, true]);
  expect(["", "a", "give it up", "今天天气很好", "你好 world", "foo()", "2026"].map(isWord)).toEqual([false, false, false, false, false, false, false]);
});
