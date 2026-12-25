import { expect, test } from "nsh/test";
import { arrange, type CardShape, dropAt, EMPTY, type Home, keyOf, layoutOf, moveCard, moveIcon, reset, setCard, settle, step, stops, targetOf, toggleIcon, widen } from "./home";

const clips = { id: "clips", widget: true, icons: ["clips/queue"], starters: ["clips/list", "clips/queue"] };
const home = (icons: string[], cards: string[] = []): Home => ({ ...EMPTY, layouts: { panel: { known: [], icons, cards: cards.map((tool) => ({ tool, wide: false })) } } });
const list = (tool: string, items: string[], wide = false): CardShape => ({ tool, wide, list: true, items });
const some = (tool: string, count: number, wide = false): CardShape => ({ tool, wide, list: false, items: Array.from({ length: count }, (_, i) => `${tool}/${i}`) });

test("新工具放上首页；拿下来以后，再启动不会又回来，恢复默认才回来", () => {
  const first = settle(EMPTY, clips);
  expect(layoutOf(first)).toEqual({ known: ["clips"], cards: [{ tool: "clips", wide: false }], icons: ["clips/queue"] });
  const removed = toggleIcon(setCard(first, "clips", false), "clips/queue");
  expect(settle(removed, clips)).toBe(removed);
  expect(settle(reset(removed), clips)).toEqual(first);
});

test("三种风格各记各的摆法", () => {
  const changed = setCard(settle(EMPTY, clips), "clips", false);
  const icons = settle({ ...changed, style: "icons" }, clips);
  expect(layoutOf(icons)).toEqual({ known: ["clips"], cards: [], icons: ["clips/list", "clips/queue"] });
  expect(layoutOf({ ...icons, style: "panel" })).toEqual(layoutOf(changed));
});

test("挪图标和卡片，不丢掉没装的工具", () => {
  const icons = home(["a", "gone", "b", "c"]);
  expect(layoutOf(moveIcon(icons, "a", 2, ["a", "b", "c"])).icons).toEqual(["b", "c", "a", "gone"]);
  expect(layoutOf(moveIcon(icons, "c", -5, ["a", "b", "c"])).icons).toEqual(["c", "a", "b", "gone"]);
  const cards = widen(home([], ["x", "gone", "y"]), "y");
  expect(layoutOf(moveCard(cards, "y", 0, ["x", "y"])).cards).toEqual([{ tool: "y", wide: true }, { tool: "x", wide: false }, { tool: "gone", wide: false }]);
});

test("半行的两张拼一排，落单的和整行的占满", () => {
  const { boxes, height } = arrange([some("a", 4), list("b", []), some("c", 8, true), some("d", 8)]);
  expect(boxes.map((b) => [b.x, b.y, b.width, b.height])).toEqual([[0, 0, 380, 230], [392, 0, 380, 230], [0, 242, 772, 128], [0, 382, 772, 128]]);
  expect(height).toBe(522);
  expect(dropAt(boxes, "a", { x: 380, y: 10 })).toBe(1);
  expect(dropAt(boxes, "d", { x: 0, y: -120 })).toBe(2);
  expect(dropAt(boxes, "a", { x: 5, y: 5 })).toBe(0);
});

test("方向键：卡片里上下走，左右换卡片，往下到图标，到头不动", () => {
  const all = stops("panel", [list("clips", ["1", "2 b"]), some("win", 5)], ["x/1", "x/2"]);
  const go = (from: string | null, ...keys: ("up" | "down" | "left" | "right")[]) => keys.reduce((at, key) => step(all, at, key), from);
  const win = (i: number) => keyOf.command("win", `win/${i}`);
  expect(go(null, "down")).toBe(keyOf.row("clips", "1"));
  const second = go(null, "down", "down")!;
  expect(targetOf(second)).toEqual({ kind: "row", tool: "clips", id: "2 b" });
  expect(go(second, "right")).toBe(win(0));
  expect(go(second, "right", "right")).toBe(win(1));
  expect(go(win(0), "left")).toBe(keyOf.row("clips", "2 b"));
  expect(go(win(0), "down")).toBe(win(4));
  expect(targetOf(go(second, "down")!).kind).toBe("icon");
  expect(go(win(3), "right")).toBe(win(3));
  expect(go(keyOf.icon("x/1"), "left")).toBe(keyOf.icon("x/1"));
  expect(go(keyOf.icon("x/2"), "right")).toBe("all");
});

test("列表风格一行一个，上下走，左右不动", () => {
  const all = stops("list", [], ["x/1", "x/2"]);
  expect(step(all, keyOf.icon("x/1"), "down")).toBe(keyOf.icon("x/2"));
  expect(step(all, keyOf.icon("x/2"), "right")).toBe(keyOf.icon("x/2"));
  expect(step(all, keyOf.icon("x/2"), "down")).toBe("all");
});
