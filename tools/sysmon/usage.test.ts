import { expect, test } from "nsh/test";
import { add, dayOf, monthStart } from "./usage";

test("一个月从几号算", () => {
  const at = new Date(2026, 0, 5);
  expect([monthStart(at, 1), monthStart(at, 5), monthStart(at, 20), monthStart(at, 31), monthStart(at, 0)]).toEqual(["2026-01-01", "2026-01-05", "2025-12-20", "2025-12-28", "2026-01-01"]);
  expect(dayOf(at)).toBe("2026-01-05");
});
test("累加", () => {
  const all = add(add(new Map(), [{ app: "a", down: 1, up: 2 }]), [{ app: "a", down: 3, up: 4 }, { app: "b", down: 5, up: 6 }]);
  expect([...all.values()]).toEqual([{ app: "a", down: 4, up: 6 }, { app: "b", down: 5, up: 6 }]);
});
