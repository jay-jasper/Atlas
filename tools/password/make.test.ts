import { expect, test } from "nsh/test";
import { password, passwordBits, phrase, phraseBits, randomBelow } from "./make";

test("每类至少一个，去掉容易看错的", () => {
  for (let i = 0; i < 300; i++) {
    const made = password({ length: 6, symbols: true, clear: true });
    expect(made.length).toBe(6);
    for (const kind of [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/]) expect(kind.test(made)).toBe(true);
    expect(/[0O1lI|]/.test(made)).toBe(false);
  }
  expect(password({ length: 20, symbols: false, clear: false })).not.toMatch(/[^A-Za-z0-9]/);
  expect(password({ length: 9999, symbols: true, clear: false }).length).toBe(128);
  expect(password({ length: NaN, symbols: true, clear: false }).length).toBe(20);
});

test("抽得均匀", () => {
  const seen = Array(10).fill(0) as number[];
  for (let i = 0; i < 20_000; i++) seen[randomBelow(10)]!++;
  expect(Math.min(...seen) > 1700 && Math.max(...seen) < 2300).toBe(true);
});

test("口令", () => {
  expect(phrase(5)).toMatch(/^([a-z]{5}-){4}[a-z]{5}$/);
  expect(phraseBits(5)).toBe(77);
  expect(passwordBits({ length: 20, symbols: true, clear: true }) > 110).toBe(true);
});
