import { expect, test } from "nsh/test";
import type { Tray } from "atlas-sdk";
import { asking, quietLine } from "./icons";

const icon = (pid: number, n = 0, name = `应用${pid}`) => ({ pid, n, app: "", titles: [name], find: [], icon: "" }) as Tray;
const ids = (all: Tray[]) => all.map((one) => `${one.pid}.${one.n}`);
test("先答的先出，没轮到的先用上次的，问完就清掉不在了的", () => {
  const next = asking([icon(1), icon(2), icon(3), icon(3, 1)]);
  expect(ids(next({ icons: [icon(3)] }).icons)).toEqual(["1.0", "2.0", "3.0"]);
  expect(ids(next({ icons: [icon(4)] }).icons)).toEqual(["1.0", "2.0", "3.0", "4.0"]);
  // 2 没回答，留着上次的；1 答了没有图标，去掉
  const end = next({ silent: [{ pid: 2, name: "应用2" }] });
  expect([ids(end.icons), end.silent, end.done]).toEqual([["2.0", "3.0", "4.0"], ["应用2"], true]);
});
test("没回答的说一声", () => {
  expect(quietLine([])).toBe(undefined);
  expect([["甲"], ["甲", "乙"], ["甲", "乙", "丙"]].every((all) => Boolean(quietLine(all)))).toBe(true);
});
