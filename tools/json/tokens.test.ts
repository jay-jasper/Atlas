import { expect, test } from "nsh/test";
import { format, Mistake, rowsOf } from "./tokens";

const wrong = (text: string) => {
  try {
    format(text, "  ");
  } catch (error) {
    const { what, line, column } = error as Mistake;
    return `${what} ${line}:${column}`;
  }
  return "没报错";
};

test("数字、键的顺序、转义原样保留", () => {
  const text = '{"b":19.99,"a":12345678901234567890,"10":1.0,"2":1e5,"s":"\\u4f60\\/","n":[],"o":{},"x":[1,{"y":null}]}';
  expect(format(format(text, "  "), "")).toBe(text);
  expect(format('{"a":[1,2],"b":{}}', "  ")).toBe('{\n  "a": [\n    1,\n    2\n  ],\n  "b": {}\n}');
  expect(format(" 5 ", "  ")).toBe("5");
});

test("哪里错了说得清", () => {
  expect(wrong('{"a":1,}')).toBe("key 1:8");
  expect(wrong('{\n  "a": 1\n  "b": 2\n}')).toBe("comma 3:3");
  expect(wrong('{"a":1')).toBe("end 1:7");
  expect(wrong("{a:1}")).toBe("unexpected 1:2");
  expect(wrong('{"a":\'x\'}')).toBe("unexpected 1:6");
  expect(wrong('["a\n"]')).toBe("string 1:2");
  expect(wrong("[1] 2")).toBe("extra 1:5");
  expect(wrong("[01]")).toBe("unexpected 1:2");
  expect(wrong("")).toBe("end 1:1");
});

test("摊平成树", () => {
  const rows = rowsOf('{"a":{"b c":[10,"x"]},"d":true}');
  expect(rows.map((r) => [r.depth, r.key, r.path, r.count])).toEqual([
    [0, "", "", 2], [1, "a", "a", 1], [2, "b c", 'a["b c"]', 2], [3, "0", 'a["b c"][0]', 0], [3, "1", 'a["b c"][1]', 0], [1, "d", "d", 0],
  ]);
});

test("一兆的内容不卡", () => {
  const big = JSON.stringify(Array.from({ length: 12_000 }, (_, i) => ({ id: i, name: `第 ${i} 个`, price: 19.99, on: true, note: null })));
  const start = Date.now();
  format(big, "  ");
  expect(Date.now() - start < 3000).toBe(true);
});
