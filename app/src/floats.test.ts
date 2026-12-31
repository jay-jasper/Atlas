import { expect, test } from "nsh/test";
import { thrice } from "./floats";

test("很快地连按三下才算，隔久了重新数", () => {
  expect([thrice(0), thrice(500), thrice(2000), thrice(2300), thrice(2600), thrice(2700)]).toEqual([false, false, false, false, true, false]);
});
