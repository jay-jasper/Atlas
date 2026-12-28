import { expect, test } from "nsh/test";
import { change, has } from "./hooks";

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
