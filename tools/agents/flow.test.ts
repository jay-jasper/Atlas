import { expect, test } from "nsh/test";
import { lookOf, next, type Session, sorted, type State, step } from "./flow";

const one = (state: State, at: number, front: Session["front"] = "", id = "a"): Session => ({ id, who: "claude", state, folder: "/x", at, front });
const none = { seen: {}, told: [] };
const ids = (all: Session[]) => all.map((s) => s.id);

test("做完：没在看就说，正看着就算看过", () => {
  const away = step([one("working", 1)], [one("done", 2)], none);
  expect(ids(away.tell)).toEqual(["a"]);
  expect(lookOf(one("done", 2), away.seen)).toBe("done");
  const here = step([one("working", 1)], [one("done", 2, "tab")], none);
  expect(here.tell).toEqual([]);
  expect(lookOf(one("done", 2), here.seen)).toBe("seen");
  // 只知道终端在最前：不弹，也不敢说看过
  const maybe = step([one("working", 1)], [one("done", 2, "app")], none);
  expect(maybe.tell).toEqual([]);
  expect(lookOf(one("done", 2), maybe.seen)).toBe("done");
});
test("回到那个标签：算看过，收掉通知；又做完一次还是没看", () => {
  const back = step([one("done", 2)], [one("done", 2, "tab")], none);
  expect(back.hush).toEqual(["a"]);
  expect(lookOf(one("done", 2), back.seen)).toBe("seen");
  expect(lookOf(one("done", 9), back.seen)).toBe("done");
});
test("出错要说，自己按 Esc 停的不说", () => {
  expect(ids(step([one("working", 1)], [one("failed", 2)], none).tell)).toEqual(["a"]);
  const stop = step([one("waiting", 1)], [one("stopped", 2)], none);
  expect([stop.tell, stop.hush]).toEqual([[], ["a"]]);
});
test("在等：只说一次；看着时不说，走开了还没回再说", () => {
  const first = step([one("working", 1)], [one("waiting", 2)], none);
  expect(ids(first.tell)).toEqual(["a"]);
  expect(step([one("waiting", 2)], [one("waiting", 8)], first).tell).toEqual([]);
  expect(step([one("working", 1)], [one("waiting", 2, "tab")], none).tell).toEqual([]);
  const maybe = step([one("working", 1)], [one("waiting", 2, "app")], none);
  expect(ids(step([one("waiting", 2, "app")], [one("waiting", 8)], maybe).tell)).toEqual(["a"]);
  // 只是换了应用，不弹
  expect(step([one("waiting", 2, "app")], [one("waiting", 2)], maybe).tell).toEqual([]);
  // 答了以后再等，又要说
  const busy = step([one("waiting", 2)], [one("working", 3)], first);
  expect(busy.hush).toEqual(["a"]);
  expect(ids(step([one("working", 3)], [one("waiting", 4)], busy).tell)).toEqual(["a"]);
});
test("刚打开不把旧的弹一遍，关了的收掉", () => {
  expect(step(null, [one("done", 1), one("waiting", 1, "", "b")], none).tell).toEqual([]);
  const gone = step([one("done", 1)], [], { seen: { a: 1 }, told: ["a"] });
  expect([gone.hush, gone.seen, gone.told]).toEqual([["a"], {}, []]);
});
test("下一个去哪", () => {
  const all = [one("done", 5, "", "d"), one("done", 9, "", "e"), one("waiting", 1, "", "w"), one("working", 10, "", "k")];
  expect(next(all, {})!.id).toBe("w");
  expect(next(all.map((s) => (s.id === "w" ? { ...s, front: "tab" as const } : s)), {})!.id).toBe("e");
  expect(next(all.filter((s) => s.id !== "w"), { e: 9 })!.id).toBe("d");
  expect(next([one("done", 5), one("working", 1, "", "k")], { a: 5 })).toBeUndefined();
  expect(ids(sorted(all, { e: 9 }))).toEqual(["w", "d", "k", "e"]);
});
