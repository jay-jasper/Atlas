import { expect, test } from "nsh/test";
import { type Emoji, search, withTone } from "./find";

const one = (text: string, zh: string, en: string, words: string, pinyin = ""): Emoji => ({ text, zh, en, words, pinyin, tones: false, group: "" });
const all = [one("😀", "露齿而笑的脸", "grinning face", "开心 笑脸 happy"), one("🐱", "猫脸", "cat face", "宠物 动物 kitten", "maolian ml"), one("😺", "咧嘴笑的猫", "grinning cat", "开心 猫咪"), one("🙂", "微笑", "slightly smiling face", "开心")];
const find = (query: string, used = {}) => search(all, query, used).map((e) => e.text).join("");

test("中英文、拼音、几个词", () => {
  expect(find("猫脸")).toBe("🐱");
  expect(find("grinning cat")).toBe("😺");
  expect(find("ml")).toBe("🐱");
  expect(find("开心")).toBe("😀😺🙂");
  expect(find("开心", { "🙂": 3 })).toBe("🙂😀😺");
  expect(find("没有")).toBe("");
});
test("肤色", () => {
  expect(withTone("👍", "\u{1F3FD}")).toBe("👍🏽");
  expect(withTone("☝️", "\u{1F3FD}")).toBe("☝🏽");
  expect(withTone("👩‍🔧", "\u{1F3FD}")).toBe("👩🏽‍🔧");
  expect(withTone("👍", "")).toBe("👍");
});
