import { expect, test } from "nsh/test";
import { type Options, referee, wanted } from "./follow";

const base: Options = { on: true, rules: { term: "en" }, last: { term: "zh", chat: "zh" }, remember: true, other: "jp", hint: true };
test("固定的最大，再是上次用的，再是别的都用的", () => {
  expect(["term", "chat", "new"].map((app) => wanted(base, app))).toEqual(["en", "zh", "jp"]);
  expect(wanted({ ...base, remember: false }, "chat")).toBe("jp");
  expect(wanted({ ...base, other: "" }, "new")).toBe("");
});
test("我们换的不当成用户换的，过一会儿再换的才是", () => {
  const one = referee();
  expect(one.heard("zh", 0)).toBe("user");
  one.changing("en", 1000);
  expect(one.heard("en", 1050)).toBe("ours");
  expect(one.heard("zh", 1700)).toBe("user");
});
test("别的程序十秒里抢了三次，停五分钟", () => {
  const one = referee();
  const said = [0, 2000, 4000].map((at) => { one.changing("en", at); return one.heard("zh", at + 100); });
  expect(said).toEqual(["ours", "ours", "fight"]);
  expect([one.resting(5000), one.resting(304_200)]).toEqual([true, false]);
});
