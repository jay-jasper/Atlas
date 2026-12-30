import { expect, test } from "nsh/test";
import { type FaceLook, faceAt, faceMoved, faceSized, inFilm, type Layout, type Mask, moved, pulled, rowsOf, shown } from "./place";
const near = (got: number[] | null, want: number[]) => { expect(got?.length).toBe(want.length); got!.forEach((v, n) => expect(Math.abs(v - want[n]!) < 1e-9).toBe(true)); };
const at: Layout = { size: [1000, 500], place: [0.1, 0.1, 0.8, 0.8], lens: [0.5, 0.5, 1], face: [0.7, 0.5, 0.1, 0.2], shape: "circle" };
const mask: Mask = { from: 0, to: 3, x: 0.4, y: 0.4, w: 0.2, h: 0.2, fill: "blur" };
const face: FaceLook = { show: true, spot: "", x: 0.5, y: 0.5, size: 0, shape: "", hides: [] };
test("录像里的位置和成片里的对得上", () => {
  near(shown(at, [0, 0, 1, 1]), [0.1, 0.1, 0.8, 0.8]);
  const close: Layout = { ...at, lens: [0.4, 0.4, 2] };
  near(shown(close, [0.4, 0.4, 0.1, 0.1]), [0.5, 0.5, 0.16, 0.16]);
  // 屏幕上拖多远，框就跟着走多远
  const [dx, dy] = inFilm(close, 0.08, 0.16);
  const [a, b] = [shown(close, [0.4, 0.4, 0.1, 0.1]), shown(close, [0.4 + dx, 0.4 + dy, 0.1, 0.1])];
  near([b[0] - a[0], b[1] - a[1]], [0.08, 0.16]);
});
test("遮住的框不出录像、不翻过去", () => {
  near([moved(mask, 9, -9).x, moved(mask, 9, -9).y], [0.8, 0]);
  const small = pulled(mask, "tl", 9, 9);
  near([small.x, small.y, small.w, small.h], [0.58, 0.58, 0.02, 0.02]);
  const big = pulled(mask, "br", 9, 0.1);
  near([big.x, big.y, big.w, big.h], [0.4, 0.4, 0.6, 0.3]);
});
test("摄像头的框", () => {
  near(faceAt(at, face), [0.7, 0.5, 0.1, 0.2]);
  expect(faceAt({ ...at, face: null }, face)).toBe(null);
  near(faceAt(at, { ...face, spot: "own", x: 1, y: 0, size: 0.4 }), [0.8, 0, 0.2, 0.4]);
  const to = faceMoved(at.face!, 0.05, 9);
  near([to.x, to.y], [0.8, 0.9]);
  const big = faceSized(at, at.face!, 0.1);
  near(faceAt(at, { ...face, ...big }), [0.7, 0.5, 0.2, 0.4]);
  near(faceAt(at, { ...face, ...faceSized(at, at.face!, 9) }), [0.7, 0.5, 0.25, 0.5]);
});
test("叠着的遮挡分行", () => {
  expect(rowsOf([{ from: 0, to: 3 }, { from: 1, to: 4 }, { from: 3, to: 5 }, { from: 3.5, to: 6 }])).toEqual([0, 1, 0, 2]);
});
