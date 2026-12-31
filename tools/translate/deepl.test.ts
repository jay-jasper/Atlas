import { expect, test } from "nsh/test";
import { bodyOf, refusal, restOf } from "./deepl";
import { blocksIn } from "./shot";

test("DeepL 的语言写法和前后文；没定原文语言就让它自己认", () => {
  expect(bodyOf({ text: "你好", to: "en", from: "zh-Hans", context: "前文" })).toEqual({ text: ["你好"], target_lang: "EN-US", source_lang: "ZH", context: "前文" });
  expect(bodyOf({ text: "你好", to: "ja" })).toEqual({ text: ["你好"], target_lang: "JA" });
});
test("太快、额度用完、密钥不对分开说；对方说等多久就等多久，没说就一次比一次久", () => {
  expect([429, 456, 403, 413, 503, 400].map((status) => refusal(status, "{}").why)).toEqual(["busy", "quota", "key", "long", "busy", "other"]);
  expect(refusal(400, '{"message":"Bad"}').message.includes("Bad")).toBe(true);
  expect([restOf(0, "3"), restOf(0, "100"), restOf(3) >= 8, restOf(1) < restOf(2)]).toEqual([3, 30, true, true]);
});
test("图上挨着的行合成一段再翻，汉字不留空格，别处的、大小不一样的不算", () => {
  const line = (text: string, x: number, y: number, width = 0.5, height = 0.04) => ({ text, box: { x, y, width, height } });
  const made = blocksIn([line("我们重新做了", 0.1, 0.1), line("搜索", 0.1, 0.15, 0.2), line("Search is", 0.1, 0.4), line("faster now", 0.1, 0.45), line("标题", 0.1, 0.55, 0.5, 0.1), line("12:30", 0.1, 0.8)], { width: 1000, height: 1000 });
  expect(made.map((one) => one.text)).toEqual(["我们重新做了搜索", "Search is faster now", "标题"]);
  expect([made[0]!.x, made[0]!.y, made[0]!.width, made[0]!.height, made[0]!.line].map((n) => Math.round(n * 1000) / 1000)).toEqual([0.1, 0.1, 0.5, 0.09, 0.04]);
});
