import { expect, test } from "nsh/test";
import { allSpots, boxOf, type Edges, FIRST, MOST, SIDES, split, withPlace, zonesOf } from "./edges";
import { FRAMES } from "./moves";

test("没改过：左右半屏、上面铺满、下面三段、四个角", () => {
  const zones = zonesOf(FIRST, []);
  expect(zones.map((z) => z.at)).toEqual(["left", "right", "top", "bottom", "bottom", "bottom", "topLeft", "topRight", "bottomLeft", "bottomRight"]);
  expect(zones.find((z) => z.at === "top")).toEqual({ at: "top", frame: [0, 0, 1, 1] });
  expect(zones.filter((z) => z.at === "bottom").map((z) => z.part)).toEqual([[0, 1 / 3], [1 / 3, 2 / 3], [2 / 3, 1]]);
});
test("分几段都接得上，中间不漏；每段先放的都是有的位置", () => {
  for (const side of SIDES) for (let count = 1; count <= MOST; count++) {
    const edges: Edges = { ...FIRST, [side]: split(side, count) };
    const own = zonesOf(edges, []).filter((z) => z.at === side);
    expect([own.length, own.at(-1)!.part?.[1] ?? 1]).toEqual([count, 1]);
    own.slice(1).forEach((z, i) => expect(z.part![0]).toBe(own[i]!.part![1]));
  }
});
test("换成自己的位置；不放的、删掉的、按点定大小的不交出去", () => {
  const own = [{ id: "custom-a", title: "窄", frame: [0, 0, 0.4, 1] as [number, number, number, number] }, { id: "custom-b", title: "定大小", size: [800, 600] as [number, number], align: [0, 0] as [number, number] }];
  let edges = withPlace(FIRST, { edge: "bottom", at: 1 }, "custom-a");
  expect(zonesOf(edges, own).find((z) => z.at === "bottom" && z.part![0] > 0.3)!.frame).toEqual([0, 0, 0.4, 1]);
  expect(edges.bottom).toEqual(["third-left", "custom-a", "third-right"]);
  for (const id of ["", "custom-gone", "custom-b"]) {
    edges = withPlace(FIRST, { edge: "topLeft", at: 0 }, id);
    expect(zonesOf(edges, own).some((z) => z.at === "topLeft")).toBe(false);
  }
  expect(FIRST.topLeft in FRAMES).toBe(true);
});
test("画出来的格子绕屏幕一圈，不重叠", () => {
  const edges: Edges = { ...FIRST, left: split("left", 4) };
  const boxes = allSpots(edges).map((spot) => boxOf(edges, spot, 600, 400, 40));
  const area = boxes.reduce((sum, [, , w, h]) => sum + w * h, 0);
  expect(Math.round(area)).toBe(600 * 400 - 520 * 320);
  expect(boxOf(edges, { edge: "left", at: 1 }, 600, 400, 40)).toEqual([0, 120, 40, 80]);
  expect(boxOf(edges, { edge: "bottomRight", at: 0 }, 600, 400, 40)).toEqual([560, 360, 40, 40]);
});
