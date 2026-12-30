import { expect, test } from "nsh/test";
import { countOf, marksOf, partsOf, secondsOf } from "./words";

test("要讲多久：中文按字，英文按词，方括号里的不念，停要算上", () => {
  expect(countOf("大家好，用 Swift 写了 12 个 [看镜头] it’s ok")).toEqual({ chars: 9, words: 3 });
  expect(secondsOf("字".repeat(240), 1)).toBe(60);
  expect(secondsOf("word ".repeat(140), 2)).toBe(30);
  expect(secondsOf("【停】[ Pause ][停一下]", 1)).toBe(4);
  expect(marksOf("好[笑]的【停】")).toEqual([{ from: 1, to: 4 }, { from: 5, to: 8 }]);
});
test("分段：空行隔开；没有空行就一行一段", () => {
  const text = "\n第一段\n还是第一段\n\n\n第二段\n";
  expect(partsOf(text, 1).map(({ line, from }) => [line, from])).toEqual([[1, 1], [5, 13]]);
  expect(text.slice(partsOf(text, 1)[1]!.from)).toBe("第二段\n");
  expect(partsOf(text, 1)[1]!.at).toBe(2);
  expect(partsOf("一\n二\n三\n", 1).map((one) => one.line)).toEqual([0, 1, 2]);
  expect(partsOf("", 1)).toEqual([]);
});
