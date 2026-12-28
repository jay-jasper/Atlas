import { expect, test } from "nsh/test";
import { compare, compareText } from "./diff";

const show = (a: string, b: string, space = false) => compareText(a, b, space).map((l) => `${{ same: " ", gone: "-", new: "+" }[l.kind]}${l.text}`);

test("按行比", () => {
  expect(show("a\nb\nc", "a\nx\nc")).toEqual([" a", "-b", "+x", " c"]);
  expect(show("", "a")).toEqual(["+a"]);
  expect(show("a", "")).toEqual(["-a"]);
  expect(show("同一段\n字", "同一段\n字")).toEqual([" 同一段", " 字"]);
  expect(show("a  b ", "a b", true)).toEqual([" a b"]);
});

test("改动的字标出来", () => {
  const [gone, fresh] = compareText("今天下午三点开会", "今天下午四点开会", false);
  expect(gone!.parts!.filter((p) => p.changed).map((p) => p.text)).toEqual(["三"]);
  expect(fresh!.parts!.filter((p) => p.changed).map((p) => p.text)).toEqual(["四"]);
  expect(compareText("完全不同", "hello", false)[0]!.parts).toBe(undefined);
});

test("两边都能还原回去", () => {
  let seed = 7;
  const roll = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  for (let round = 0; round < 200; round++) {
    const make = () => Array.from({ length: roll(12) }, () => "abcd"[roll(4)]!);
    const [a, b] = [make(), make()];
    const edits = compare(a, b, (x, y) => x === y);
    expect(edits.filter((e) => e.kind !== "new").map((e) => e.item)).toEqual(a);
    expect(edits.filter((e) => e.kind !== "gone").map((e) => e.item)).toEqual(b);
  }
});

test("差很多的长文字不卡", () => {
  const start = Date.now();
  compareText(Array.from({ length: 5000 }, (_, i) => `甲 ${i}`).join("\n"), Array.from({ length: 5000 }, (_, i) => `乙 ${i}`).join("\n"), false);
  expect(Date.now() - start < 6000).toBe(true);
});
