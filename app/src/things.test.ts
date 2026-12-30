import { expect, test } from "nsh/test";
import { checkedThings } from "./things";

test("存着的坏条目丢掉，好的留下", () => {
  const good = { id: "/Applications/Xcode.app", kind: "app", title: "Xcode", value: "/Applications/Xcode.app", hotkey: "cmd+alt+x" };
  expect(checkedThings({ [good.id]: good, a: { ...good, id: "b" }, c: { id: "c", kind: "command", title: "", value: "" }, d: null, e: { id: "e", kind: "file", title: 1, value: "" }, f: { ...good, id: "f", hotkey: 3 } })).toEqual({ [good.id]: good });
  expect([checkedThings(null), checkedThings("x"), checkedThings([1])]).toEqual([{}, {}, {}]);
});
