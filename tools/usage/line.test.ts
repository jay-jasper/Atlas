import { expect, test } from "nsh/test";
import { blocked, connect, disconnect, lineOf } from "./line";

const S = "/a b/it's/claude-line.sh";
const back = (text: string) => { const on = connect(text, S); expect(lineOf(on.text, S)).toBe("ours"); JSON.parse(on.text); return disconnect(on.text, S).text; };

test("没有状态行：加上再去掉，一个字符都不差", () => {
  for (const text of [
    '{\n  "model": "x",\n  "env": { "A": "}, \\"statusLine\\": {" },\n  "list": [1, [2], {"a": "]"}],\n  "n": -1.5e3,\n  "ok": true\n}\n',
    '{\n\t"model": "x"\n}', '{"model":"x","a":[1,2]}', '{ "a": null }\n', "{}", "{}\n",
  ]) expect(back(text)).toBe(text);
  expect(back("")).toBe("{}\n");
  expect(JSON.parse(connect("", S).text)).toEqual({ statusLine: { type: "command", command: `'/a b/it'\\''s/claude-line.sh'` } });
});
test("别的几行一个字符都不动，只多出来几行", () => {
  const text = '{\n  "model": "x",\n  "list": [1,   2]\n}\n';
  const { text: next, plus, minus } = connect(text, S);
  expect(minus).toEqual([]);
  expect(next.split("\n").filter((line) => !plus.includes(line)).join("\n")).toBe(text);
});
test("已有状态行：接着原来的，别的设置留着，去掉就还原", () => {
  const own = `jq -r '"[\\(.model)] $5"' | sed 's/a b/c/'`;
  const text = `{\n  "statusLine": {\n    "type": "command",\n    "padding":   2,\n    "command":  ${JSON.stringify(own)},\n    "refreshInterval": 5\n  },\n  "z": 1\n}\n`;
  expect(lineOf(text, S)).toBe("theirs");
  const on = connect(text, S);
  const line = JSON.parse(on.text).statusLine;
  expect([line.padding, line.refreshInterval]).toEqual([2, 5]);
  expect(line.command.startsWith("'/a b/")).toBe(true);
  expect(on.minus.length + on.plus.length).toBe(2);
  expect(disconnect(on.text, S).text).toBe(text);
  expect(connect(on.text, S).text).toBe(on.text); // 再点一次不会套两层
});
test("连上以后用户自己换掉的，不去动", () => {
  const text = '{"statusLine":{"type":"command","command":"mine"}}';
  expect(disconnect(text, S).text).toBe(text);
});
test("加上以后又改了别的，只去掉自己的", () => {
  const on = JSON.parse(connect('{\n  "a": 1\n}\n', S).text);
  const moved = JSON.stringify({ a: 1, statusLine: on.statusLine }, null, 2);
  expect(JSON.parse(disconnect(moved, S).text)).toEqual({ a: 1 });
  expect(JSON.parse(disconnect(JSON.stringify({ a: 1, statusLine: on.statusLine, b: 2 }), S).text)).toEqual({ a: 1, b: 2 });
});
test("看不懂的不碰", () => {
  for (const text of ["{ bad", "[]", '{"a":1} // 说明']) expect(() => connect(text, S)).toThrow();
  expect(lineOf('{"statusLine":{"type":"command"}}', S)).toBe("odd");
  expect(() => connect('{"statusLine":null}', S)).toThrow();
  expect([blocked('{"disableAllHooks":true}'), blocked("")]).toEqual([true, false]);
});
