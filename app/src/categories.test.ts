import { expect, test } from "nsh/test";
import { CATEGORIES } from "./categories";
import { contrast } from "./theme";

test("16 个类别，白色图标都看得清", () => {
  const all = Object.entries(CATEGORIES);
  expect(all.length).toBe(16);
  expect(all.filter(([, color]) => contrast(color, "#FFFFFF") < 4.5)).toEqual([]);
});
