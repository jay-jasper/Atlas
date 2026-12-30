// 每条命令该把窗口放哪。只算，不碰系统。
import type { Direction, FrontWindow, Moved, Place, Rect } from "atlas-sdk";

const T = 1 / 3;
/** 连按同一个半屏键，依次是这几种宽度。 */
const CYCLE = [1 / 2, 2 / 3, 1 / 3];
export const FRAMES: Record<string, Rect> = {
  left: [0, 0, 0.5, 1], right: [0.5, 0, 0.5, 1], top: [0, 0, 1, 0.5], bottom: [0, 0.5, 1, 0.5],
  "top-left": [0, 0, 0.5, 0.5], "top-right": [0.5, 0, 0.5, 0.5], "bottom-left": [0, 0.5, 0.5, 0.5], "bottom-right": [0.5, 0.5, 0.5, 0.5],
  fill: [0, 0, 1, 1],
  "third-left": [0, 0, T, 1], "third-center": [T, 0, T, 1], "third-right": [2 * T, 0, T, 1],
  "fourth-1": [0, 0, 0.25, 1], "fourth-2": [0.25, 0, 0.25, 1], "fourth-3": [0.5, 0, 0.25, 1], "fourth-4": [0.75, 0, 0.25, 1],
  "sixth-1": [0, 0, T, 0.5], "sixth-2": [T, 0, T, 0.5], "sixth-3": [2 * T, 0, T, 0.5],
  "sixth-4": [0, 0.5, T, 0.5], "sixth-5": [T, 0.5, T, 0.5], "sixth-6": [2 * T, 0.5, T, 0.5],
  comfortable: [0.2, 0.2, 0.6, 0.6],
  "two-thirds-left": [0, 0, 2 * T, 1], "two-thirds-center": [T / 2, 0, 2 * T, 1], "two-thirds-right": [T, 0, 2 * T, 1],
};

/** 甩窗口：每个方向放到哪。 */
export const THROWS: Record<Direction, Rect> = {
  left: FRAMES.left!, right: FRAMES.right!, top: FRAMES.fill!, bottom: FRAMES.bottom!,
  topLeft: FRAMES["top-left"]!, topRight: FRAMES["top-right"]!, bottomLeft: FRAMES["bottom-left"]!, bottomRight: FRAMES["bottom-right"]!,
};

const cycled = (id: string, step: number): Rect | undefined => {
  const size = CYCLE[step % CYCLE.length]!;
  if (id === "left") return [0, 0, size, 1];
  if (id === "right") return [1 - size, 0, size, 1];
  if (id === "top") return [0, 0, 1, size];
  if (id === "bottom") return [0, 1 - size, 1, size];
  return FRAMES[id];
};

/** 动过的一个窗口。 */
export interface Memory {
  /** 第一次动它之前的位置。 */
  original: Rect;
  /** 上次放完在哪。不在这了，就是用户自己动过。 */
  last: Rect;
  command: string;
  step: number;
  frame?: Rect;
}

const near = (a: Rect, b: Rect) => a.every((n, i) => Math.abs(n - b[i]!) <= 2);
export const untouched = (memory: Memory | undefined, bounds: Rect) => (memory && near(memory.last, bounds) ? memory : undefined);

export interface Plan {
  to: Place;
  command: string;
  step: number;
  frame?: Rect;
}

/** 连按同一个：换大小、去下一块屏、不变。 */
export type Again = "size" | "screen" | "same";

/** 屏幕从左到右、从上到下数，往后 `by` 个是哪块。 */
function beside(front: FrontWindow, by: number): number {
  const order = front.screens.map((_, i) => i).sort((a, b) => {
    const [p, q] = [front.screens[a]!.frame, front.screens[b]!.frame];
    return p[0] - q[0] || p[1] - q[1];
  });
  return order[(order.indexOf(front.screen) + by + order.length) % order.length]!;
}

/** 和最前面那个叠在一起的，最底下的一个。每次把它提上来，就能一个个翻过去。 */
export const underneath = (front: { id: number; bounds: Rect }, all: { id: number; bounds: Rect }[]) =>
  all.filter((w) => w.id !== front.id && w.bounds.every((n, i) => Math.abs(n - front.bounds[i]!) <= 24)).at(-1);

const OPPOSITE: Record<string, string> = { left: "right", right: "left", top: "bottom", bottom: "top" };
/** 只有这几条看旁边占了多少。 */
export const sideways = (command: string) => command in OPPOSITE;
/**
 * 对面贴边放着一个窗口时，剩下的那块。`all` 从前往后排；只看对面最上面那个，压在它下面的不算。
 * 对面正好一半、没贴满、或者剩得太少，都是 `null`，照常放半屏。
 */
export function leftover(command: string, front: FrontWindow, all: { id: number; bounds: Rect }[], gap: number, margin: number): Rect | null {
  const { area } = front.screens[front.screen]!;
  const across = command === "left" || command === "right" ? 0 : 1;
  const down = 1 - across;
  const [from, size] = [area[across]! + margin, area[across + 2]! - 2 * margin];
  const nearSide = OPPOSITE[command] === "left" || OPPOSITE[command] === "top";
  const spot = nearSide ? from + size * 0.1 : from + size * 0.9;
  const middle = area[down]! + area[down + 2]! / 2;
  const inside = (b: Rect, axis: number, n: number) => n >= b[axis]! && n <= b[axis]! + b[axis + 2]!;
  const other = all.find((w) => w.id !== front.id && inside(w.bounds, across, spot) && inside(w.bounds, down, middle))?.bounds;
  if (!other) return null;
  const slack = gap + 8;
  const near = (a: number, b: number) => Math.abs(a - b) <= slack;
  const [start, end] = [other[across]!, other[across]! + other[across + 2]!];
  if (!near(nearSide ? start : end, nearSide ? from : from + size) || !near(other[down + 2]!, area[down + 2]! - 2 * margin)) return null;
  // 中间留的空，两边各让一半
  const line = ((nearSide ? end + gap / 2 : start - gap / 2) - from) / size;
  if (line < 0.2 || line > 0.8 || Math.abs(line - 0.5) < 0.02) return null;
  const share: [number, number] = nearSide ? [line, 1 - line] : [0, line];
  return across === 0 ? [share[0], 0, share[1], 1] : [0, share[0], 1, share[1]];
}

/** 该怎么动；没什么可做的（没有别的屏幕、没有可还原的）是 `null`。`rest` 是 `leftover` 算的。 */
export function plan(command: string, front: FrontWindow, seen: Memory | undefined, gap: number, margin: number, again: Again = "size", rest: Rect | null = null): Plan | null {
  const memory = untouched(seen, front.bounds);
  const [x, y, w, h] = front.bounds;
  const { area } = front.screens[front.screen]!;
  if (command === "restore") return memory ? { to: { bounds: memory.original }, command, step: 0 } : null;
  if (command === "center") {
    const width = Math.min(w, area[2]);
    const height = Math.min(h, area[3]);
    return { to: { bounds: [Math.round(area[0] + (area[2] - width) / 2), Math.round(area[1] + (area[3] - height) / 2), width, height] }, command, step: 0 };
  }
  const room = { left: area[0] + margin, top: area[1] + margin, right: area[0] + area[2] - margin, bottom: area[1] + area[3] - margin };
  const free: Record<string, Rect> = {
    height: [x, room.top, w, room.bottom - room.top],
    width: [room.left, y, room.right - room.left, h],
    "move-left": [room.left, y, w, h],
    "move-right": [room.right - w, y, w, h],
    "move-up": [x, room.top, w, h],
    "move-down": [x, room.bottom - h, w, h],
  };
  if (free[command]) return { to: { bounds: free[command] }, command, step: 0 };
  if (command === "next-screen" || command === "previous-screen") {
    if (front.screens.length < 2) return null;
    const screen = beside(front, command === "next-screen" ? 1 : -1);
    if (memory?.frame) return { to: { frame: memory.frame, gap, margin, screen }, command: memory.command, step: memory.step, frame: memory.frame };
    const next = front.screens[screen]!.area;
    const width = Math.min(w, next[2]);
    const height = Math.min(h, next[3]);
    // 剩下的空处按同样的比例分，靠右的还靠右
    const share = (at: number, start: number, room: number) => (room > 0 ? Math.min(1, Math.max(0, (at - start) / room)) : 0);
    return {
      to: {
        bounds: [
          Math.round(next[0] + share(x, area[0], area[2] - w) * (next[2] - width)),
          Math.round(next[1] + share(y, area[1], area[3] - h) * (next[3] - height)), width, height,
        ],
      },
      command, step: 0,
    };
  }
  const repeated = memory?.command === command;
  if (again === "screen" && repeated && front.screens.length > 1) return { to: { frame: FRAMES[command]!, gap, margin, screen: beside(front, 1) }, command, step: 0, frame: FRAMES[command] };
  // 第一下填满旁边剩的，接着按从半屏开始换
  if (rest && !(repeated && again === "size")) return { to: { frame: rest, gap, margin }, command, step: -1, frame: rest };
  const step = repeated && again === "size" ? memory.step + 1 : 0;
  const frame = cycled(command, step)!;
  return { to: { frame, gap, margin }, command, step, frame };
}

/** 用户自己存的位置。`frame` 是屏幕的比例；`size` 是多少点，`align` 是靠哪边（0 左上，0.5 居中，1 右下）。 */
export type Saved = { id: string; title: string } & ({ frame: Rect } | { size: [number, number]; align: [number, number] });

export function placeSaved(saved: Saved, front: FrontWindow, gap: number, margin: number): Plan {
  const done = { command: saved.id, step: 0 };
  if ("frame" in saved) return { ...done, to: { frame: saved.frame, gap, margin }, frame: saved.frame };
  const { area } = front.screens[front.screen]!;
  const [w, h] = saved.size;
  const [ax, ay] = saved.align;
  return { ...done, to: { bounds: [area[0] + Math.round((area[2] - w) * ax), area[1] + Math.round((area[3] - h) * ay), w, h] } };
}

/** 在预览里画出大概落在哪。 */
export function previewOf(saved: Saved, area: Rect): Rect {
  if ("frame" in saved) return saved.frame;
  const screens = [{ frame: area, area }];
  const { to } = placeSaved(saved, { id: 0, app: "", name: "", bounds: area, screen: 0, screens }, 0, 0);
  const [x, y, w, h] = (to as { bounds: Rect }).bounds;
  const part = (n: number, of: number) => Math.min(1, Math.max(0, n / of));
  return [part(x - area[0], area[2]), part(y - area[1], area[3]), part(w, area[2]), part(h, area[3])];
}

/** 一条命令会把窗口放到屏幕的哪一块，先给用户看影子。没什么可放的是 `null`。 */
export function landing(command: string, front: FrontWindow, seen?: Memory): Rect | null {
  if (FRAMES[command]) return FRAMES[command]!;
  const to = plan(command, front, seen, 0, 0)?.to;
  // 去别的屏的，这块屏上画不出来
  if (!to || "frame" in to || /screen$/.test(command)) return null;
  const { area } = front.screens[front.screen]!;
  const [x, y, w, h] = to.bounds;
  return [(x - area[0]) / area[2], (y - area[1]) / area[3], w / area[2], h / area[3]];
}

/** 把 `count` 个窗口排满一块屏：每个占哪。最后一行不满时，那一行的平分整行。 */
export function tiles(count: number, sideBySide: boolean, landscape = true): Rect[] {
  const across = sideBySide ? count : Math.ceil(Math.sqrt(count));
  const lines = Math.ceil(count / across);
  return Array.from({ length: count }, (_, i): Rect => {
    const line = Math.floor(i / across);
    const inLine = line === lines - 1 ? count - across * line : across;
    const [a, b] = [(i % across) / inLine, line / lines];
    return landscape ? [a, b, 1 / inLine, 1 / lines] : [b, a, 1 / lines, 1 / inLine];
  });
}

/** 贴到半边以后，剩下的另一半；不是半屏就是 `null`。 */
export function otherHalf([x, y, w, h]: Rect, area: Rect, gap: number, margin: number): { area: Rect; frame: Rect } | null {
  const [ax, ay, aw, ah] = area;
  const close = (a: number, b: number) => Math.abs(a - b) <= gap + margin + 4;
  const make = (id: string): { area: Rect; frame: Rect } => {
    const frame = FRAMES[id]!;
    return { frame, area: [Math.round(ax + frame[0] * aw), Math.round(ay + frame[1] * ah), Math.round(frame[2] * aw), Math.round(frame[3] * ah)] };
  };
  if (close(h, ah) && close(w, aw / 2)) return make(close(x, ax) ? "right" : "left");
  if (close(w, aw) && close(h, ah / 2)) return make(close(y, ay) ? "bottom" : "top");
  return null;
}

/** 放完以后记什么。 */
export function remember(seen: Memory | undefined, moved: Moved, done: Plan): Memory {
  const original = untouched(seen, moved.before)?.original ?? moved.before;
  return { original, last: moved.bounds, command: done.command, step: done.step, frame: done.frame };
}

/** 没放到位时差在哪；放好了是 `null`。 */
export function shortfall({ before, bounds, target }: Moved): "stuck" | "width" | "height" | null {
  if (bounds[2] > target[2] + 2) return near(before, bounds) && !near(before, target) ? "stuck" : "width";
  if (bounds[3] > target[3] + 2) return near(before, bounds) && !near(before, target) ? "stuck" : "height";
  return near(before, bounds) && Math.hypot(bounds[0] - target[0], bounds[1] - target[1]) > 4 ? "stuck" : null;
}
