import { expect, test } from "nsh/test";
import { askedFaces, faces } from "./faces";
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
test("颜文字：常找的都有，不重样，中英文都能搜", () => {
  const list = faces(true);
  const look = (query: string) => search(list, query, {})[0]?.text;
  expect(new Set(list.map((e) => e.text)).size).toBe(list.length);
  expect([look("掀桌"), look("摊手"), look("shrug"), look("table flip"), look("熊"), look("谢谢")]).toEqual(["(╯°□°）╯︵ ┻━┻", "¯\\_(ツ)_/¯", "¯\\_(ツ)_/¯", "(╯°□°）╯︵ ┻━┻", "ʕ•ᴥ•ʔ", "(人´∀`)"]);
  for (const word of ["开心", "难过", "生气", "害羞", "加油", "晚安", "抱抱", "猫", "无语", "hello", "sorry", "cry"]) expect(search(list, word, {}).length > 0).toBe(true);
});
test("在表情里打“颜文字”就换过去", () => {
  expect([askedFaces("颜文字"), askedFaces("颜文字 开心"), askedFaces("Kaomoji cat"), askedFaces("开心"), askedFaces("")]).toEqual(["", "开心", "cat", null, null]);
});
