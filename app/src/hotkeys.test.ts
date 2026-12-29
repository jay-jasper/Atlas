import { expect, test } from "nsh/test";
import { globalKeys, share } from "./hotkeys";

const want = (command: string, keys: string) => ({ command, title: command, keys });

test("同一个键先来的用，打开 Atlas 的键谁也不能占", () => {
  const { use, clash } = share([want("a", "alt+space"), want("b", "alt+t"), want("c", "alt+t"), want("d", "alt+d")], "alt+space");
  expect(use.map((w) => w.command)).toEqual(["b", "d"]);
  expect(clash).toEqual([{ command: "a", with: "Atlas" }, { command: "c", with: "b", owner: "b" }]);
});

test("同一个键的不同写法算一个", () => {
  expect(share([want("a", "cmd+shift+k"), want("b", "shift+cmd+k")], "alt+space").clash.map((c) => c.command)).toEqual(["b"]);
});

test("全系统的键要带修饰键，或者是 F 键", () => {
  expect(["cmd+k", "ctrl+alt+space", "mod+shift+v", "f5", "shift+f12"].filter((keys) => !globalKeys(keys))).toEqual([]);
  expect(["k", "shift+k", "space", "enter", ""].filter(globalKeys)).toEqual([]);
});
