import { expect, test } from "nsh/test";
import type { Listening } from "atlas-sdk";
import { matches, portsIn, short, sorted } from "./ports";

test("从报错里找端口", () => {
  expect(portsIn("Error: listen EADDRINUSE: address already in use :::3000")).toEqual([3000]);
  expect(portsIn("http://localhost:5173/ 和 127.0.0.1:8080")).toEqual([5173, 8080]);
  expect(portsIn("Port 4000 is in use")).toEqual([4000]);
  expect(portsIn("3000")).toEqual([3000]);
  for (const text of ["12:30:45", "99999", "2026-12-25", "你好"]) expect(portsIn(text)).toEqual([]);
});

test("筛选和排序", () => {
  const one = (ports: number[], more: Partial<Listening> = {}): Listening => ({ pid: 9, started: "1", user: "a", mine: true, ports, everyone: false, name: "node", command: "node server.js", folder: "/Users/a/shop", app: "", icon: "", ...more });
  expect(matches(one([3000]), "30")).toBe(true);
  expect(matches(one([3000]), ":3000")).toBe(true);
  expect(matches(one([3000]), "shop")).toBe(true);
  expect(matches(one([3000]), "5173")).toBe(false);
  expect(sorted([one([88], { mine: false }), one([5000], { command: "/System/x" }), one([8080]), one([3000])]).map((o) => o.ports[0])).toEqual([3000, 8080, 5000, 88]);
  expect(short("/Users/a/shop")).toBe("~/shop");
});
