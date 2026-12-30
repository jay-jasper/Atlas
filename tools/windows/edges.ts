// 拖到屏幕边和角上，放到哪。只算，不碰系统。
import type { Edge, Rect, Snapping } from "atlas-sdk";
import { FRAMES, type Saved } from "./moves";

export const SIDES = ["left", "right", "top", "bottom"] as const;
export type Side = (typeof SIDES)[number];
export const CORNERS = ["topLeft", "topRight", "bottomLeft", "bottomRight"] as const;
export type Corner = (typeof CORNERS)[number];
/** 每条边分几段、每段放哪，从左或从上数；角只有一格。写的是位置的编号，空的是不放。 */
export type Edges = Record<Side, string[]> & Record<Corner, string>;
/** 一条边最多分几段。 */
export const MOST = 4;

export const FIRST: Edges = {
  left: ["left"], right: ["right"], top: ["fill"], bottom: ["third-left", "third-center", "third-right"],
  topLeft: "top-left", topRight: "top-right", bottomLeft: "bottom-left", bottomRight: "bottom-right",
};
/** 分成几段时先放什么，用户再改。 */
const SPLIT: Record<Side, string[][]> = {
  left: [["left"], ["top-left", "bottom-left"], ["top-left", "left", "bottom-left"], ["top-left", "left", "third-left", "bottom-left"]],
  right: [["right"], ["top-right", "bottom-right"], ["top-right", "right", "bottom-right"], ["top-right", "right", "third-right", "bottom-right"]],
  top: [["fill"], ["left", "right"], ["left", "fill", "right"], ["fourth-1", "fourth-2", "fourth-3", "fourth-4"]],
  bottom: [["bottom"], ["bottom-left", "bottom-right"], ["third-left", "third-center", "third-right"], ["fourth-1", "fourth-2", "fourth-3", "fourth-4"]],
};
export const split = (side: Side, count: number): string[] => SPLIT[side][count - 1]!;

/** 哪一格：哪条边的第几段，或者哪个角（`at` 是 0）。 */
export interface Spot {
  edge: Edge;
  at: number;
}
const isSide = (edge: Edge): edge is Side => (SIDES as readonly string[]).includes(edge);
export const placeAt = (edges: Edges, { edge, at }: Spot): string => (isSide(edge) ? edges[edge][at] ?? "" : edges[edge]);
export const withPlace = (edges: Edges, { edge, at }: Spot, id: string): Edges => ({ ...edges, [edge]: isSide(edge) ? edges[edge].map((old, i) => (i === at ? id : old)) : id });
export const allSpots = (edges: Edges): Spot[] => [...SIDES.flatMap((edge) => edges[edge].map((_, at) => ({ edge, at }))), ...CORNERS.map((edge) => ({ edge, at: 0 }))];

/** 一个编号是屏幕的哪一块。删掉了的、按点定大小的没有。 */
export const frameOf = (id: string, own: Saved[]): Rect | undefined => {
  const mine = own.find((one) => one.id === id);
  return mine && "frame" in mine ? mine.frame : FRAMES[id];
};
/** 交给 Atlas 的。不放的不写，碰到也没反应；角上不放的，照碰到的那条边算。 */
export const zonesOf = (edges: Edges, own: Saved[]): Snapping["zones"] =>
  allSpots(edges).flatMap((spot) => {
    const frame = frameOf(placeAt(edges, spot), own);
    if (!frame) return [];
    const count = isSide(spot.edge) ? edges[spot.edge].length : 1;
    return [{ at: spot.edge, frame, ...(count > 1 ? { part: [spot.at / count, (spot.at + 1) / count] as [number, number] } : {}) }];
  });

/** 画在边长 `width × height` 的屏幕上时，这一格在哪。边和角都画成 `thick` 厚。 */
export function boxOf(edges: Edges, { edge, at }: Spot, width: number, height: number, thick: number): Rect {
  if (!isSide(edge)) return [edge.endsWith("Left") ? 0 : width - thick, edge.startsWith("top") ? 0 : height - thick, thick, thick];
  const count = edges[edge].length;
  const upright = edge === "left" || edge === "right";
  const long = ((upright ? height : width) - 2 * thick) / count;
  const from = thick + long * at;
  if (upright) return [edge === "left" ? 0 : width - thick, from, thick, long];
  return [from, edge === "top" ? 0 : height - thick, long, thick];
}
