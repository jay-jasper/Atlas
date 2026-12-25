import { expect, test } from "nsh/test";
import { CATEGORIES, PALETTE } from "./categories";
import { contrast } from "./theme";

test("16 个类别，白色图标在底色最浅的地方也看得清", () => {
  expect(Object.keys(CATEGORIES).length).toBe(16);
  expect(Object.entries(PALETTE).filter(([, shades]) => shades.some((c) => contrast(c, "#FFFFFF") < 3))).toEqual([]);
});
