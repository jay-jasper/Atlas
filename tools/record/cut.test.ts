import { expect, test } from "nsh/test";
import { move, resize, room, stepOf } from "./cut";
const z = (from: number, to: number) => ({ from, to, x: 0.5, y: 0.5, scale: 2 });
test("放大的段落不重叠、不出头", () => {
  const all = [z(1, 3), z(5, 7)];
  expect(room(all, 2, 10)).toBe(null);
  expect(room(all, 3, 10)).toEqual({ from: 3, to: 5 });
  expect(room(all, 7.5, 9)).toEqual({ from: 7.5, to: 9 });
  expect(room(all, 9, 9)).toEqual({ from: 8.5, to: 9 });
  expect(room([z(0, 1), z(1.2, 2)], 1.1, 9)).toBe(null);
  expect(move(all, 0, all[0]!, 9, 10)).toEqual(z(3, 5));
  expect(move(all, 0, all[0]!, -9, 10)).toEqual(z(0, 2));
  expect(resize(all, 0, all[0]!, 9, 10)).toEqual(z(1, 5));
  expect(resize(all, 1, all[1]!, -9, 10)).toEqual(z(5, 5.5));
  expect(stepOf(60, 900)).toBe(5);
});
