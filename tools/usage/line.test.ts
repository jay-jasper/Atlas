import { expect, test } from "nsh/test";
import { blocked, connect, disconnect, limitsIn, lineOf, type Settings } from "./line";

/** 照着改，和 Atlas 改文件的结果一样。 */
function apply(settings: Settings, change: { at: string[]; value?: unknown } | null): Settings {
  const next = JSON.parse(JSON.stringify(settings)) as any;
  if (!change) return next;
  const [last, ...above] = [...change.at].reverse();
  const place = above.reverse().reduce((at, name) => at[name], next);
  if (change.value === undefined) delete place[last!];
  else place[last!] = change.value;
  return next;
}

test("没有状态行：加上再去掉，和原来一样", () => {
  const on = apply({}, connect({}));
  expect(lineOf(on)).toBe("ours");
  expect(on.statusLine).toEqual({ type: "command", command: '/bin/sh "$HOME/.claude/atlas/claude-line.sh"' });
  expect(apply(on, disconnect(on))).toEqual({});
});
test("已有状态行：接着原来的，别的设置留着，去掉就还原", () => {
  const own = `jq -r '"[\\(.model)] $5"' | sed 's/a b/c/'`;
  const before = { statusLine: { type: "command", padding: 2, command: own } };
  expect(lineOf(before)).toBe("theirs");
  const change = connect(before);
  expect(change!.at).toEqual(["statusLine", "command"]);
  const on = apply(before, change);
  expect((on.statusLine as any).padding).toBe(2);
  expect(connect(on)).toBe(null); // 再点一次不会套两层
  expect(apply(on, disconnect(on))).toEqual(before);
});
test("连上以后用户自己换掉的，和看不懂的，都不去动", () => {
  expect(disconnect({ statusLine: { type: "command", command: "mine" } })).toBe(null);
  for (const statusLine of [null, "x", { type: "command" }, { command: " " }]) {
    expect(lineOf({ statusLine })).toBe("odd");
    expect(connect({ statusLine })).toBe(null);
  }
  expect([blocked({ disableAllHooks: true }), blocked({})]).toEqual([true, false]);
});
test("读记下的数，坏的那行不要", () => {
  expect(limitsIn("300 23.5 2000000000 1999990000\n坏的\n10080 41 2000500000\n")).toEqual([{ minutes: 300, used: 23.5, resets: 2e12, at: 1999990000000 }]);
  expect(limitsIn("")).toEqual([]);
});
