// 整套窗口：记下现在的，放回去。位置按占所在屏幕的比例记，换了分辨率也放得对。
import { AtlasError, commands, type OpenWindow, type Rect, say, windows } from "atlas-sdk";
import { signal } from "nsh";
import { saved } from "../shared/saved";

/** 一格。`app` 空着就是任意窗口。 */
export interface Slot {
  app: string;
  name: string;
  title: string;
  /** 屏幕的编号，拔了再插也不变。 */
  screen: string;
  frame: Rect;
}
export interface Layout {
  id: string;
  title: string;
  windows: Slot[];
}
/** 没放好的一格。`at` 是第几格。 */
export interface Missed {
  at: number;
  slot: Slot;
  why: string;
}
export interface Done {
  moved: number;
  missed: Missed[];
}
type Display = { id: string; frame: Rect; area: Rect };

export const ATLAS = "dev.atlas.app";
const layouts = saved<Layout[]>("layouts", []);
export const allLayouts = () => layouts();
export const layoutsReady = () => layouts.ready;
export const layoutById = (id: string) => layouts().find((one) => one.id === id);
/** 每个布局上次放完的结果。从快捷键运行的，打开布局页也看得到。 */
const results = signal<Record<string, Done>>({});
export const resultOf = (id: string) => results()[id];

const four = (n: number) => Math.round(n * 10000) / 10000;
export function capture(open: OpenWindow[], screens: Display[]): Slot[] {
  return open.flatMap((w) => {
    const screen = screens[w.screen];
    if (!screen) return [];
    const [ax, ay, aw, ah] = screen.area;
    const [x, y, width, height] = w.bounds;
    return [{ app: w.app, name: w.name, title: w.title, screen: screen.id, frame: [four((x - ax) / aw), four((y - ay) / ah), four(width / aw), four(height / ah)] as Rect }];
  });
}
/** 拖第 `at` 格的边，变成 `next`；原来贴着这条边的格子跟着让，不留缝也不叠上。 */
export function reshape(slots: Slot[], at: number, next: Rect): Slot[] {
  const LEAST = 0.05;
  const { frame: old, screen } = slots[at]!;
  const near = (a: number, b: number) => Math.abs(a - b) < 0.012;
  return slots.map((slot, i) => {
    if (i === at) return { ...slot, frame: next.map(four) as Rect };
    if (slot.screen !== screen) return slot;
    const frame = [...slot.frame] as Rect;
    for (const axis of [0, 1] as const) {
      const down = (1 - axis) as 0 | 1;
      const [mine, own] = [slot.frame[down + 2]!, old[down + 2]!];
      // 至少有一半挨着才算并排
      if (Math.min(slot.frame[down] + mine, old[down] + own) - Math.max(slot.frame[down], old[down]) <= Math.min(mine, own) / 2) continue;
      const [start, end] = [slot.frame[axis], slot.frame[axis] + slot.frame[axis + 2]!];
      const [from, to] = [next[axis], next[axis] + next[axis + 2]!];
      if (near(start, old[axis] + old[axis + 2]!) && !near(to, start) && end - to >= LEAST) [frame[axis], frame[axis + 2]] = [four(to), four(end - to)];
      else if (near(end, old[axis]) && !near(from, end) && from - start >= LEAST) frame[axis + 2] = four(from - start);
    }
    return { ...slot, frame };
  });
}
/** 两格里的应用对调，格子不动。 */
export const swap = (slots: Slot[], a: number, b: number): Slot[] =>
  slots.map((slot, i) => (i === a || i === b ? { ...slots[i === a ? b : a]!, screen: slot.screen, frame: slot.frame } : slot));

export const appsIn = (slots: Slot[]) => [...new Set(slots.filter((s) => s.app).map((s) => s.name))];
export function nameFor(slots: Slot[]): string {
  const names = appsIn(slots);
  return names.slice(0, 3).join(say("、", ", ")) + (names.length > 3 ? "…" : "");
}

/** 每格配哪个窗口：先找标题一样的，再按顺序配同一个应用的，任意窗口最后按从前往后拿剩下的。 */
export function assign(slots: Slot[], open: OpenWindow[]): (OpenWindow | undefined)[] {
  const left = [...open];
  const found: (OpenWindow | undefined)[] = slots.map(() => undefined);
  const take = (fits: (slot: Slot, w: OpenWindow) => boolean) => slots.forEach((slot, i) => {
    const n = found[i] ? -1 : left.findIndex((w) => fits(slot, w));
    if (n >= 0) found[i] = left.splice(n, 1)[0];
  });
  take((slot, w) => slot.app !== "" && w.app === slot.app && w.title === slot.title);
  take((slot, w) => slot.app !== "" && w.app === slot.app);
  take((slot) => slot.app === "");
  return found;
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const WAIT = 15_000;

/** 放回去。`launch` 是没开的应用也打开，等它出窗口。 */
export async function restore(slots: Slot[], ignored: string[], launch: boolean, screens?: Display[]): Promise<Done> {
  const displays = screens ?? (await windows.screens());
  const look = async () => (await windows.list()).filter((w) => w.app !== ATLAS && !ignored.includes(w.app));
  let open = await look();
  const absent = launch ? [...new Set(slots.map((s) => s.app))].filter((app) => app && !ignored.includes(app) && !open.some((w) => w.app === app)) : [];
  const unknown = new Set<string>();
  for (const app of absent) if (!(await windows.open(app))) unknown.add(app);
  const waiting = absent.filter((app) => !unknown.has(app));
  const missing = () => waiting.some((app) => !open.some((w) => w.app === app));
  for (const end = Date.now() + WAIT; missing() && Date.now() < end;) {
    await sleep(400);
    open = await look();
  }
  // 刚打开的应用，窗口常常一个接一个出来
  if (waiting.length) {
    await sleep(600);
    open = await look();
  }

  const missed: Missed[] = [];
  let moved = 0;
  for (const [at, one] of assign(slots, open).entries()) {
    const slot = slots[at]!;
    const miss = (why: string) => missed.push({ at, slot, why });
    if (!one) {
      miss(
        slot.app === "" ? say("没有更多窗口可用", "no window left for it")
        : ignored.includes(slot.app) ? say("在“忽略的应用”中", "in “Ignored apps”")
        : unknown.has(slot.app) ? say("未运行且无法打开，可能未安装", "not running and couldn’t be opened. It may not be installed")
        : waiting.includes(slot.app) ? say("已打开，但 15 秒内未出现窗口", "opened, but no window showed up in 15 seconds")
        : say("未打开、已最小化，或在其他桌面上", "closed, minimized or on another desktop"),
      );
      continue;
    }
    const screen = displays.findIndex((d) => d.id === slot.screen);
    try {
      const { bounds, target } = await windows.move(one.id, { frame: slot.frame, screen: Math.max(0, screen) });
      const off = Math.hypot(bounds[0] - target[0], bounds[1] - target[1]) > 30;
      if (off) miss(say("无法移动", "it can’t be moved"));
      else if (screen < 0) miss(say("原屏幕未连接，已放到主屏幕", "its display isn’t connected, so it went to the main one"));
      else moved++;
    } catch (error) {
      if (error instanceof AtlasError && error.code !== "failed" && error.detail !== "partial") throw error;
      const detail = error instanceof AtlasError ? error.detail : "";
      miss(detail.includes("fullscreen") ? say("处于全屏状态", "it’s full screen") : detail.includes("gone") ? say("恢复期间已关闭", "it was closed in the meantime") : say("无法移动", "it can’t be moved"));
    }
  }
  return { moved, missed };
}
export async function restoreLayout(layout: Layout, ignored: string[]): Promise<Done> {
  const done = await restore(layout.windows, ignored, true);
  results.set({ ...results(), [layout.id]: done });
  return done;
}
/** 一句话说清楚：放好几个，没放好的是谁、为什么。 */
export function sayDone({ moved, missed }: Done): string {
  if (!missed.length) return say(`${moved} 个窗口已全部放置`, moved === 1 ? "The window is in place" : `All ${moved} windows are in place`);
  const some = missed.slice(0, 2).map(({ slot, why }) => `${slot.app ? slot.name : say("任意窗口", "Any window")}${say("：", ": ")}${why}`).join(say("；", "; "));
  const more = missed.length > 2 ? say(`；还有 ${missed.length - 2} 个，可在“布局”页面查看`, `; ${missed.length - 2} more, listed under Layouts`) : "";
  return say(`已放置 ${moved} 个。`, `Placed: ${moved}. `) + some + more;
}

/** 现在的窗口和屏幕。只有当前桌面上看得到的。 */
export async function current(ignored: string[]): Promise<{ slots: Slot[]; screens: Display[] }> {
  const [screens, open] = [await windows.screens(), await windows.list()];
  return { screens, slots: capture(open.filter((w) => w.app !== ATLAS && !ignored.includes(w.app)), screens) };
}

/** 存下来，也做成一条命令。编号相同就换掉。Atlas 没答应是 `false`。 */
export async function keepLayout(layout: Layout): Promise<boolean> {
  await layouts.ready;
  const keywords = ["布局", "工作区", "layout", "workspace", ...appsIn(layout.windows)].slice(0, 12);
  if (!(await commands.save({ id: layout.id, title: layout.title, icon: "assets/layouts.svg", keywords }))) return false;
  if (results()[layout.id]) results.set(Object.fromEntries(Object.entries(results()).filter(([id]) => id !== layout.id)));
  await layouts.set(layoutById(layout.id) ? layouts().map((one) => (one.id === layout.id ? layout : one)) : [layout, ...layouts()]);
  return true;
}
/** 和清单里的 `layouts`、`layout-save` 不会重复。 */
export const newId = () => `layout-${Date.now().toString(36)}`;
export async function forgetLayout(id: string): Promise<boolean> {
  if (!(await commands.delete(id))) return false;
  await layouts.set(layouts().filter((one) => one.id !== id));
  return true;
}

/** 每种显示器组合最后的样子，自动记。 */
const auto = saved<Record<string, Slot[]>>("displays", {});
const EVERY = 30_000;
const MOST = 12;
const keyOf = (screens: Display[]) => screens.map((s) => s.id).sort().join("+");
let watching = false;
let listening = false;
let known = "";
let busy = false;

async function record(ignored: string[]): Promise<void> {
  if (busy || (await windows.status()).allowed === "none") return;
  const { slots, screens } = await current(ignored);
  // 屏幕刚变、窗口还乱着的时候不记，等系统说变完了
  if (busy || !slots.length || keyOf(screens) !== known) return;
  const others = Object.entries(auto()).filter(([key]) => key !== known);
  await auto.set(Object.fromEntries([...others.slice(1 - MOST), [known, slots]]));
}
/** 打开“插拔显示器时放回去”以后才开始看，关了就停。返回停的办法。 */
export function followDisplays(ignored: () => string[], told: (moved: number) => void): () => void {
  watching = true;
  const quietly = (job: Promise<unknown>) => void job.catch((error: unknown) => console.warn(String(error)));
  if (!listening) windows.onScreens(() => {
    if (!watching) return;
    quietly((async () => {
      const screens = await windows.screens();
      if (keyOf(screens) === known) return;
      known = keyOf(screens);
      await auto.ready;
      const last = auto()[known];
      if (!last || (await windows.status()).allowed === "none") return;
      busy = true;
      try {
        const { moved } = await restore(last, ignored(), false, screens);
        if (moved) told(moved);
      } finally {
        busy = false;
      }
    })());
  });
  listening = true;
  quietly(windows.screens().then((screens) => {
    known = keyOf(screens);
    return auto.ready.then(() => record(ignored()));
  }));
  const timer = setInterval(() => quietly(record(ignored())), EVERY);
  return () => {
    watching = false;
    clearInterval(timer);
  };
}
