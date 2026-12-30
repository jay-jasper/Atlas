import { expect, test } from "nsh/test";
import { change, eventsOf, has, reached, stale } from "./hooks";

const HOOK = "/a b/hook.sh";
test("加上再去掉，和原来一模一样", () => {
  const before = '{\n  "model": "x",\n  "hooks": {\n    "Stop": [\n      {\n        "hooks": [\n          {\n            "type": "command",\n            "command": "mine"\n          }\n        ]\n      }\n    ]\n  },\n  "z": 1\n}\n';
  const on = change(before, "claude", HOOK, true);
  expect(has(on, HOOK)).toBe(true);
  expect(JSON.parse(on).hooks.Stop).toHaveLength(2);
  expect(change(on, "claude", HOOK, true)).toBe(on);
  expect(change(on, "claude", HOOK, false)).toBe(before);
});
test("没有文件、坏的文件", () => {
  expect(JSON.parse(change("", "codex", HOOK, true)).hooks.Notification).toBeUndefined();
  expect(() => change("{ bad", "claude", HOOK, true)).toThrow();
  expect(() => change('{"hooks":[]}', "claude", HOOK, true)).toThrow();
});
test("旧版 Claude Code 不认识的不写", () => {
  const at = (version: string) => Object.keys(JSON.parse(change("", "claude", HOOK, true, version)).hooks);
  expect(at("2.1.334")).toContain("StopFailure");
  expect(at("2.1.334")).toContain("PostToolUseFailure");
  expect(at("2.1.334").includes("Interrupt")).toBe(false);
  expect(at("2.1.335")).toContain("Interrupt");
  expect(at("2.0.44").includes("PermissionRequest")).toBe(false);
  // 看不出是哪一版，只写最早就有的
  expect(at("")).toEqual(["SessionStart", "UserPromptSubmit", "PostToolUse", "Notification", "Stop"]);
  expect(reached("2.1.99", "2.1.335")).toBe(false);
  expect(reached("3.0.0", "2.1.335")).toBe(true);
});
test("Codex 的两个最多 3 秒", () => {
  const { hooks } = JSON.parse(change("", "codex", HOOK, true));
  expect([hooks.Interrupt[0].hooks[0].timeout, hooks.SessionEnd[0].hooks[0].timeout, hooks.Stop[0].hooks[0].timeout]).toEqual([3, 3, 5]);
  expect(eventsOf("codex", "")).toContain("Interrupt");
});
test("以前连过的要更新", () => {
  const old = change("", "claude", HOOK, true, "2.1.300");
  expect(stale(old, "claude", HOOK, "2.1.300")).toBe(false);
  expect(stale(old, "claude", HOOK, "2.1.335")).toBe(true);
  expect(stale(old, "claude", HOOK, "2.1.77")).toBe(true); // 换回了旧版，多的要去掉
  expect(stale(old, "claude", HOOK, "")).toBe(false);
  expect(stale("{}", "claude", HOOK, "2.1.335")).toBe(false);
  expect(stale(change(old, "claude", HOOK, true, "2.1.335"), "claude", HOOK, "2.1.335")).toBe(false);
});
