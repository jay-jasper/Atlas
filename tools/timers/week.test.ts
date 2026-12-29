import { expect, test } from "nsh/test";
import { goals, monday, type Session, week } from "./week";

const at = (day: number, hour = 10) => new Date(2026, 11, day, hour).getTime();
const one = (day: number, minutes: number, goal = "", hour = 10): Session => ({ at: at(day, hour), spent: minutes * 60_000, goal, full: true });
test("从周一排到周日，别的周不算", () => {
  const start = monday(at(29));
  expect([start, monday(at(28, 0)), monday(new Date(2027, 0, 3, 23).getTime()), monday(at(29), -1)]).toEqual([at(28, 0), at(28, 0), at(28, 0), at(21, 0)]);
  const all = [one(27, 60), one(28, 25), one(28, 25, "", 23), one(31, 50), { ...one(28, 5), at: new Date(2027, 0, 3, 23, 59).getTime() }, { ...one(28, 5), at: new Date(2027, 0, 4).getTime() }];
  expect(week(all, start).map((d) => d.spent / 60_000)).toEqual([50, 0, 0, 50, 0, 0, 5]);
});
test("同一件事加在一起，没写的排最后", () => {
  expect(goals([one(29, 25, "写周报"), one(29, 90), one(29, 30, "看书"), one(29, 25, "写周报"), one(28, 99, "昨天")], at(29, 0)).map((g) => [g.goal, g.spent / 60_000])).toEqual([["写周报", 50], ["看书", 30], ["", 90]]);
});
