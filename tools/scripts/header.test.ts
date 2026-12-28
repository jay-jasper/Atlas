import { expect, test } from "nsh/test";
import { idOf, plain, readHeader } from "./header";

test("读 Raycast 写法的注释头", () => {
  const one = readHeader(`#!/bin/bash
# Required parameters:
# @raycast.schemaVersion 1
# @raycast.title Search Something
# @raycast.mode silent
# @raycast.packageName Web
# @raycast.argument1 { "type": "text", "placeholder": "query", "percentEncoded": true }
# @raycast.argument2 { "type": "dropdown", "placeholder": "lang", "optional": true, "data": [{"title": "中文", "value": "zh"}] }
# @raycast.needsConfirmation true
echo hi # @raycast.title 不是第一个
`, "a.sh");
  expect(one.title).toBe("Search Something");
  expect(one.mode).toBe("silent");
  expect(one.confirm).toBe(true);
  expect(one.arguments.length).toBe(2);
  expect(one.arguments[0]!.encoded).toBe(true);
  expect(one.arguments[1]!.options[0]!.value).toBe("zh");
  expect(one.arguments[1]!.optional).toBe(true);
});
test("别的语言的注释、没有注释头、写坏的参数", () => {
  expect(readHeader("// @raycast.title Node\n// @atlas.output replace", "x.js").output).toBe("replace");
  expect(readHeader("-- @raycast.title 苹果脚本", "x.applescript").title).toBe("苹果脚本");
  expect(readHeader("echo 1", "clean-up_now.sh").title).toBe("clean up now");
  expect(readHeader('# @raycast.argument1 {bad', "x.sh").arguments.length).toBe(0);
});
test("编号合规矩，颜色码去得掉", () => {
  expect(/^[a-z0-9-]+$/.test(idOf("/脚本/你好.sh"))).toBe(true);
  expect(idOf("/a") === idOf("/b")).toBe(false);
  expect(plain("\u001b[31m红\u001b[0m")).toBe("红");
});
