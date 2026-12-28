import { expect, test } from "nsh/test";
import { readRates } from "./rates";

test("读欧洲央行的表，不完整的不要", () => {
  const text = `<Cube time='2026-12-24'><Cube currency='USD' rate='1.0987'/><Cube currency='JPY' rate='163.2'/></Cube>`;
  expect(readRates(text)).toEqual({ date: "2026-12-24", of: { USD: "1.0987", JPY: "163.2" } });
  expect(readRates("<html>503</html>")).toBe(null);
});
