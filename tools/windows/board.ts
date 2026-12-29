// 制图板上的几何：拖一块、挪位置、拖边，都落在格线上。只算，不画。
import type { Rect } from "atlas-sdk";

export type Spot = [x: number, y: number];
/** 几列几行。 */
export type Cells = [columns: number, rows: number];
/** 拖的是什么：新的一块，或者现在这块的哪条边。两个 0 是整块挪。 */
export type Hold = "new" | [x: -1 | 0 | 1, y: -1 | 0 | 1];

/** 按在哪。`at` 和 `size` 是板上的点，`frame` 是比例。 */
export function grab(frame: Rect | null, at: Spot, size: Spot): Hold {
  if (!frame) return "new";
  const side = (axis: 0 | 1): -1 | 0 | 1 | null => {
    const [start, end] = [frame[axis] * size[axis], (frame[axis] + frame[axis + 2]!) * size[axis]];
    const reach = Math.min(8, (end - start) / 4); // 很小的一块，中间也要留得出地方挪
    const p = at[axis];
    if (p < start - 8 || p > end + 8) return null;
    return p < start + reach ? -1 : p > end - reach ? 1 : 0;
  };
  const [x, y] = [side(0), side(1)];
  return x === null || y === null ? "new" : [x, y];
}

/** 从 `from` 拖到 `to` 以后是哪一块。全是比例。 */
export function drag(hold: Hold, start: Rect | null, from: Spot, to: Spot, cells: Cells): Rect {
  const axis = (i: 0 | 1): [at: number, length: number] => {
    const count = cells[i];
    if (hold === "new" || !start) {
      const cell = (n: number) => Math.min(count - 1, Math.max(0, Math.floor(n * count)));
      const [a, b] = [cell(from[i]), cell(to[i])];
      return [Math.min(a, b) / count, (Math.abs(a - b) + 1) / count];
    }
    const by = to[i] - from[i];
    const snap = (n: number) => Math.round(n * count) / count;
    const [at, length] = [start[i], start[i + 2]!];
    // 没动的那个方向不吸附，原来不在格线上的不会自己跳
    if (Math.abs(by) < 1e-6) return [at, length];
    if (hold[i] === 0) return hold[1 - i] === 0 ? [Math.max(0, Math.min(1 - length, snap(at + by))), length] : [at, length];
    if (hold[i] === 1) return [at, Math.min(1, Math.max(at + 1 / count, snap(at + length + by))) - at];
    const left = Math.max(0, Math.min(at + length - 1 / count, snap(at + by)));
    return [left, at + length - left];
  };
  const [[x, w], [y, h]] = [axis(0), axis(1)];
  return [x, y, w, h];
}

export const same = (a: Rect, b: Rect) => a.every((n, i) => Math.abs(n - b[i]!) < 1e-4);

export type Group = "halves" | "thirds" | "quarters" | "others";
export function groupOf(id: string): Group {
  if (id.includes("third")) return "thirds";
  if (["left", "right", "top", "bottom"].includes(id)) return "halves";
  return /^(top|bottom|fourth)-/.test(id) ? "quarters" : "others";
}
