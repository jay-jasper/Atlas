import { expect, test } from "nsh/test";
import { trayId, trayOf } from "./trays";

const one = { pid: 7, n: 2, app: "com.a", titles: ["一", "电量"], icon: "" };

test("记住的编号里写着哪个应用的哪一个，坏了的不认", () => {
  expect(trayOf(trayId(one))).toEqual({ app: "com.a", n: 2, name: "电量" });
  expect(trayOf(trayId({ ...one, titles: ["一"] }))!.name).toBe("");
  for (const bad of ["", "tray:", "tray:{}", 'tray:["",1,""]', 'tray:["a","b",""]', '["a",1,""]']) expect(trayOf(bad)).toBe(undefined);
});
