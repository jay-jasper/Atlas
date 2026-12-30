import { expect, test } from "nsh/test";
import { LANGUAGES } from "../shared/languages";
import { search, sorted, touched, usualOf } from "./tongues";

const ids = (all: { value: string }[]) => all.map((one) => one.value);
test("用过的排最上面，不够补互译的两种；位置照原来的表，最多六种", () => {
  expect(ids(usualOf([], "zh-Hans", "en"))).toEqual(["zh-Hans", "en"]);
  expect(ids(usualOf(["fr", "ja", "en"], "zh-Hans", "en"))).toEqual(["zh-Hans", "en", "ja", "fr"]);
  expect(ids(usualOf(["ja", "fr", "en"], "zh-Hans", "en"))).toEqual(["zh-Hans", "en", "ja", "fr"]);
  expect(touched(["en", "fr"], ["fr", "", "ja"])).toEqual(["fr", "ja", "en"]);
  expect(touched(["a", "b", "c", "d", "e", "f"], ["g"]).length).toBe(6);
  const all = sorted(usualOf(["vi"], "zh-Hans", "en"));
  expect([ids(all).slice(0, 4), all.length]).toEqual([["zh-Hans", "en", "vi", "zh-Hant"], LANGUAGES.length]);
});
test("中文名、拼音、首字母、英文名、它自己的名字、编号都能找，每种都有名字可找", () => {
  const found = (text: string) => ids(search(LANGUAGES, text));
  expect(["法语", "fayu", "French", "franc", "espanol", "Рус", "日本", "zh-hant"].map((text) => found(text)[0])).toEqual(["fr", "fr", "fr", "fr", "es", "ru", "ja", "zh-Hant"]);
  expect(found("en")[0]).toBe("en");
  expect(found("中文")).toEqual(["zh-Hans", "zh-Hant"]);
  expect(found("yu")).toEqual(["vi"]);
  expect(found("牙")).toEqual(["es", "pt"]);
  expect(found("火星")).toEqual([]);
  expect(found("  ").length).toBe(LANGUAGES.length);
  for (const { value } of LANGUAGES) expect(search(LANGUAGES, value)[0]!.value).toBe(value);
});
