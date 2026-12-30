import { expect, test } from "nsh/test";
import { isOld, readRates } from "./rates";

test("读欧洲央行的表，不完整的不要", () => {
  const text = `<Cube time='2026-12-24'><Cube currency='USD' rate='1.0987'/><Cube currency='JPY' rate='163.2'/></Cube>`;
  expect(readRates(text)).toEqual({ date: "2026-12-24", of: { USD: "1.0987", JPY: "163.2" } });
  expect(readRates("<html>503</html>")).toBe(null);
});

test("过时的看得出来：一天多没连上，或者表上的日子太早；过个周末不算", () => {
  const now = Date.parse("2026-12-28T09:00:00Z"); // 星期一
  const hour = 3600_000;
  expect(isOld("2026-12-24", now - hour, now)).toBe(false);
  expect(isOld("2026-12-24", now - 25 * hour, now)).toBe(true);
  expect(isOld("2026-12-10", now - hour, now)).toBe(true);
});
