import type { Rect } from "atlas-sdk";
import { expect, test } from "nsh/test";
import { drag, grab, groupOf, same } from "./board";
import { FRAMES } from "./moves";

const about = (a: Rect, b: Rect) => expect([same(a, b), a]).toEqual([true, a]);

test("拖出一块：占满经过的格子，往回拖、拖出界都行", () => {
  about(drag("new", null, [0.6, 0.6], [0.1, 0.1], [4, 2]), [0, 0, 0.75, 1]);
  about(drag("new", null, [0.6, 0.1], [3, -2], [12, 6]), [7 / 12, 0, 5 / 12, 1 / 6]);
});
test("挪：落在格线上，不出界，大小不变；只横着拖时上下不跳", () => {
  about(drag([0, 0], FRAMES.comfortable!, [0.5, 0.5], [0.56, 0.5], [12, 6]), [0.25, 0.2, 0.6, 0.6]);
  about(drag([0, 0], FRAMES.comfortable!, [0.5, 0.5], [2, 2], [12, 6]), [0.4, 0.4, 0.6, 0.6]);
});
test("拖边：只动那条边，最小一格", () => {
  about(drag([1, 0], FRAMES.left!, [0.5, 0.5], [0.66, 0.9], [12, 6]), [0, 0, 2 / 3, 1]);
  about(drag([-1, 0], FRAMES.right!, [0.5, 0.5], [2, 0.5], [12, 6]), [11 / 12, 0, 1 / 12, 1]);
  about(drag([1, -1], FRAMES["bottom-left"]!, [0.5, 0.5], [0.74, 0.34], [12, 6]), [0, 1 / 3, 0.75, 2 / 3]);
});
test("按在哪：边、角、中间、外面", () => {
  const at = (x: number, y: number) => grab(FRAMES.left!, [x, y], [600, 400]);
  expect([at(299, 200), at(2, 398), at(150, 200), at(400, 200)]).toEqual([[1, 0], [-1, 1], [0, 0], "new"]);
  expect(grab(null, [1, 1], [600, 400])).toBe("new");
});
test("每个内置位置都有组", () => {
  const all = Object.keys(FRAMES);
  const of = (group: string) => all.filter((id) => groupOf(id) === group).length;
  expect([of("halves"), of("thirds"), of("quarters"), of("others")]).toEqual([4, 6, 8, 8]);
});
