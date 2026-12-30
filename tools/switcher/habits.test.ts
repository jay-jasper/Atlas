import { expect, test } from "nsh/test";
import { type Habits, learn } from "./habits";

test("记最近选的，换了就换，太多丢最旧的", () => {
  let all: Habits = {};
  for (let i = 0; i < 205; i++) all = learn(all, `w${i}`, "a.b");
  all = learn(learn(all, "bwl", "com.notes"), "w9", "c.d");
  expect([Object.keys(all).length, all.bwl, all.w9, all.w0, all.w204]).toEqual([200, "com.notes", "c.d", undefined, "a.b"]);
});
