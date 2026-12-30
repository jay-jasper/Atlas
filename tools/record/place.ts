// 预览上的框：录像里的位置、成片里的位置、屏幕上的点，在这里换。框都是 [左, 上, 宽, 高]，占的比例，左上角起。
export type Box = [number, number, number, number];
/** 停着的那一帧现在怎么摆，画它的程序报来的。`lens` 是镜头的中心和倍数。 */
export interface Layout {
  size: [number, number];
  place: Box;
  lens: [number, number, number];
  face: Box | null;
  shape: string;
}
export interface FaceLook {
  show: boolean;
  /** 四个角，`own` 是自己拖的，空的是录的时候在哪。 */
  spot: "" | "tl" | "tr" | "bl" | "br" | "own";
  x: number;
  y: number;
  /** 占成片短边多少，0 是跟录的时候一样。 */
  size: number;
  shape: "" | "circle" | "square" | "wide";
  hides: { from: number; to: number }[];
}
export interface Mask {
  from: number;
  to: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** `blur` 或者一种颜色。 */
  fill: string;
}
const hold = (v: number, low: number, high: number) => Math.min(Math.max(v, low), Math.max(low, high));
const inside = ([x, y, w, h]: Box): Box => [hold(x, 0, 1 - w), hold(y, 0, 1 - h), w, h];

/** 录像里的一块，放大以后在成片的哪里。 */
export function shown(at: Layout, [x, y, w, h]: Box): Box {
  const [[left, top, wide, high], [cx, cy, scale]] = [at.place, at.lens];
  return [left + wide * (0.5 + (x - cx) * scale), top + high * (0.5 + (y - cy) * scale), w * scale * wide, h * scale * high];
}
/** 成片里挪了这么多，是录像里的多少。 */
export const inFilm = (at: Layout, dx: number, dy: number): [number, number] => [dx / at.place[2] / at.lens[2], dy / at.place[3] / at.lens[2]];

const LEAST = 0.02;
export const moved = (m: Mask, dx: number, dy: number): Mask => { const [x, y] = inside([m.x + dx, m.y + dy, m.w, m.h]); return { ...m, x, y }; };
/** 拖一个角：对面的角不动，拖不出录像，也不会翻过去。 */
export function pulled(m: Mask, corner: "tl" | "tr" | "bl" | "br", dx: number, dy: number): Mask {
  let [l, t, r, b] = [m.x, m.y, m.x + m.w, m.y + m.h];
  if (corner.endsWith("l")) l = hold(l + dx, 0, r - LEAST); else r = hold(r + dx, l + LEAST, 1);
  if (corner.startsWith("t")) t = hold(t + dy, 0, b - LEAST); else b = hold(b + dy, t + LEAST, 1);
  return { ...m, x: l, y: t, w: r - l, h: b - t };
}

/** 摄像头在成片的哪里。拖着的时候新的一帧还没画好，先自己算。 */
export function faceAt(at: Layout, face: FaceLook): Box | null {
  if (!at.face) return null;
  const [W, H] = at.size;
  let [, , w, h] = at.face;
  if (face.size > 0) {
    const wide = (face.shape || at.shape) === "wide";
    w = (face.size * Math.min(W, H) * (wide ? 1.4 : 1)) / W;
    h = (w * W * (wide ? 9 / 16 : 1)) / H;
  }
  if (face.spot !== "own") return [at.face[0] + (at.face[2] - w) / 2, at.face[1] + (at.face[3] - h) / 2, w, h];
  return inside([face.x - w / 2, face.y - h / 2, w, h]);
}
/** 从 `box` 挪开这么多。大小也记下，免得换了形状跟着变。 */
export function faceMoved(box: Box, dx: number, dy: number): Pick<FaceLook, "spot" | "x" | "y"> {
  const [x, y, w, h] = inside([box[0] + dx, box[1] + dy, box[2], box[3]]);
  return { spot: "own", x: x + w / 2, y: y + h / 2 };
}
/** 拖右下角改大小，左上角不动。 */
export function faceSized(at: Layout, box: Box, dx: number): Pick<FaceLook, "spot" | "x" | "y" | "size"> {
  const [W, H] = at.size;
  const wide = at.shape === "wide";
  const flat = ((wide ? 9 / 16 : 1) * W) / H;
  const w = hold(box[2] + dx, (0.1 * Math.min(W, H)) / W, Math.min(1 - box[0], (1 - box[1]) / flat));
  return { spot: "own", x: box[0] + w / 2, y: box[1] + (w * flat) / 2, size: (w * W) / Math.min(W, H) / (wide ? 1.4 : 1) };
}

/** 时间上叠着的排到下一行。 */
export function rowsOf(all: { from: number; to: number }[]): number[] {
  const ends: number[] = [];
  return all.map((one) => {
    const free = ends.findIndex((end) => end <= one.from);
    const n = free < 0 ? ends.length : free;
    ends[n] = one.to;
    return n;
  });
}
