import { expect, test } from "nsh/test";
import { KINDS, ulid, uuid7 } from "./ids";

test("UUID v7：版本、时间、顺序", () => {
  const at = Date.parse("2030-01-01T00:00:00Z");
  const many = Array.from({ length: 5000 }, () => uuid7(at));
  expect(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(many[0]!)).toBe(true);
  expect(parseInt(many[0]!.replace("-", "").slice(0, 12), 16)).toBe(at);
  expect([...many].sort()).toEqual(many);
  expect(new Set(many).size).toBe(many.length);
});

test("ULID 和 Nano ID 的长度和字符", () => {
  expect(ulid(0).slice(0, 10)).toBe("0000000000");
  expect(ulid(1469918176385).slice(0, 10)).toBe("01ARYZ6S41"); // 规范里的例子
  expect(/^[\w-]{21}$/.test(KINDS.find((k) => k.id === "nano")!.make())).toBe(true);
});
