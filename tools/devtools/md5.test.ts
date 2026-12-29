import { expect, test } from "nsh/test";
import { expected, hashes } from "./md5";

const of = async (text: string) => Object.fromEntries((await hashes(new TextEncoder().encode(text))).map((h) => [h.name, h.value]));

test("和标准答案一致", async () => {
  expect((await of("")).MD5).toBe("d41d8cd98f00b204e9800998ecf8427e");
  expect((await of("abc")).MD5).toBe("900150983cd24fb0d6963f7d28e17f72");
  expect((await of("12345678901234567890123456789012345678901234567890123456789012345678901234567890")).MD5).toBe("57edf4a22be3c955ac49da2e2107b67a");
  expect((await of("a".repeat(56))).MD5).toBe("3b0c8ac703f828b04c6c197006d17218");
  expect((await of("abc"))["SHA-1"]).toBe("a9993e364706816aba3e25717850c26c9cd0d89d");
  expect((await of("abc"))["SHA-256"]).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

test("期望值里可以带别的字", () => {
  expect(expected("SHA256 (a.zip) = BA7816BF8F01CFEA414140DE5DAE2223B00361A396177A9CB410FF61F20015AD")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  expect(expected("d41d8cd98f00b204e9800998ecf8427e  a.zip")).toBe("d41d8cd98f00b204e9800998ecf8427e");
  expect(expected("hello")).toBe("");
});
