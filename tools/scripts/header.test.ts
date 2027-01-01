import { expect, test } from "nsh/test";
import { byName, fresh, idOf, plain, readHeader } from "./header";
import { offer, valuesOf } from "./offer";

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

test("名字里的数字按大小排", () => {
  expect(["b", "a10", "a2", "A1"].sort(byName)).toEqual(["A1", "a2", "a10", "b"]);
});

test("新脚本的开头自己读得回来，名字里的斜杠换掉", () => {
  const { file, text } = fresh("a/b\n c", false);
  expect(file).toBe("a-b  c.sh");
  expect(text.startsWith("#!/bin/zsh\n")).toBe(true);
  expect(readHeader(text, file).title).toBe("a/b  c");
  expect(fresh("x", true).text.startsWith("\ufeff# @raycast.title x")).toBe(true);
});
test("说成 AI 能用的一项", () => {
  const script = { ...readHeader('#!/bin/bash\n# @raycast.title 查快递\n# @raycast.description 看到哪了\n# @raycast.argument1 { "type": "text", "placeholder": "单号", "percentEncoded": true }\n# @raycast.argument2 { "type": "dropdown", "placeholder": "哪家", "optional": true, "data": [{ "title": "顺丰", "value": "sf" }] }\n', "a.sh"), id: "run-a" };
  const one = offer(script);
  expect(one.effect).toBe("change");
  expect(one.input).toEqual({ value1: { type: "text", title: { zh: "单号", en: "单号" }, describe: "单号" }, value2: { type: "choice", title: { zh: "哪家", en: "哪家" }, describe: "哪家", options: ["sf"], optional: true } });
  expect(valuesOf(script, { value1: "a b" })).toEqual(["a%20b", ""]);
});
