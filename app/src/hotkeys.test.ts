import { expect, test } from "nsh/test";
import { share } from "./hotkeys";

const want = (command: string, keys: string) => ({ command, title: command, keys });

test("同一个键先来的用，打开 Atlas 的键谁也不能占", () => {
  const { use, clash } = share([want("a", "alt+space"), want("b", "alt+t"), want("c", "alt+t"), want("d", "alt+d")], "alt+space");
  expect(use.map((w) => w.command)).toEqual(["b", "d"]);
  expect(clash).toEqual([{ command: "a", with: "Atlas" }, { command: "c", with: "b" }]);
});
