import { expect, test } from "nsh/test";
import manifest from "./atlas.json";
import { encoded, guess, opened } from "./guess";
import { CODE, TIME } from "./guess";

test("清单里的正则和这里的是同一条", () => expect(manifest.results).toBe(`${CODE}|(?i:${TIME})`));
test("像什么就给什么", () => {
  expect(guess("aGVsbG8gd29ybGQh").map((r) => r.title)).toEqual(["hello world!"]);
  expect(guess("%E4%BD%A0%E5%A5%BD")[0]!.title).toBe("你好");
  expect(guess("1700000000").some((r) => r.title === "1700000000")).toBe(true);
  expect(guess("1700000000").some((r) => r.note?.includes("Base64"))).toBe(false);
  expect(guess("3 PM").length).toBeGreaterThan(0);
  expect(guess("今天吃什么")).toEqual([]);
});
test("解开的不会在编码那组里再出现", () => {
  const text = "aGVsbG8gd29ybGQh";
  expect(encoded(text).some((r) => r.title === opened(text)[0]!.title)).toBe(false);
  expect(encoded("a b").map((r) => r.title)).toContain("a%20b");
});
