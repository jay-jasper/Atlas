// 自己画的悬浮窗：提示条、盖满屏幕的休息画面、垫在窗口后面的暗幕。要 `overlay`，盖满屏幕另要 `overlay.cover`。
// 不抢用户正在打字的地方；空的地方鼠标能穿过去。工具停了，窗口跟着没了。
import { effect, host, type JSX, type Point, untracked, View } from "nsh";
import { type Display, displays, Window, type WindowRef } from "nsh/desktop";
import { call, colors, look, post } from "./host";
import { showing } from "./audio";
import { closed, listen, type Showing } from "./job";
import { heardAccess } from "./program";
import { perform } from "./tool";

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
/** 放哪。`notch` 是刘海两边，没有刘海就在最上面正中；`caret` 是正在打字的光标下面，应用不说就放窗口中间偏下。 */
export type OverlayPlace = "top" | "bottom" | "center" | "notch" | "caret" | "pointer" | "cover" | "desktop" | Box | { under: number };
export interface OverlayOptions {
  at: OverlayPlace;
  /** 最大占多大。里面没画的地方是透明的，鼠标能穿过去。盖满屏幕的不用写。 */
  size?: { width: number; height: number };
  /** `here`（默认）是指针所在的那块屏，`all` 是每块屏一个，插拔时跟着变。 */
  screens?: "here" | "all";
  /** 鼠标全部穿过去。默认只有空的地方能穿过。 */
  through?: boolean;
  /** 截屏、录屏里看不到。 */
  shy?: boolean;
  /** 跟着指针走，左上角离指针多远。 */
  follow?: Point;
  /** 离边多远，默认 12。 */
  gap?: number;
  /** 盖住菜单栏和别的应用的菜单。盖满屏幕、能点的默认就是。 */
  high?: boolean;
  /** 能在里面打字。打开时会拿走键盘。 */
  keys?: boolean;
  /** 旁白读出来的名字。 */
  title?: string;
}
export interface Overlay {
  /** 换个地方。 */
  move: (at: OverlayPlace) => Promise<void>;
  close: () => void;
  /** 怎么关的都会叫：自己关的、用户按 `Esc` 的。 */
  onClose: (run: () => void) => void;
}

interface Spot extends Box {
  kind: "caret" | "window" | "pointer";
  /** Windows 上从第几块屏的左上角算；Mac 上没有。 */
  screen?: number;
}
const inside = ({ bounds: { origin, size } }: Display, { x, y }: Point) => x >= origin.x && x < origin.x + size.width && y >= origin.y && y < origin.y + size.height;
async function spotOf(what: "caret" | "pointer"): Promise<Spot | null> {
  const spot = await call<Spot | null>("overlay.spot", { what });
  const from = spot?.screen === undefined ? undefined : displays()[spot.screen]?.bounds.origin;
  return spot && from ? { ...spot, x: spot.x + from.x, y: spot.y + from.y } : spot;
}

/** 窗口摆在哪。`spot` 是光标或指针。整个都留在屏幕里。 */
export function boundsOf(at: OverlayPlace, screen: Display, size: { width: number; height: number }, gap: number, spot?: Spot | null): Box {
  const [all, room] = [screen.bounds, screen.visibleBounds];
  if (at === "cover" || at === "desktop" || (typeof at === "object" && "under" in at)) return { ...all.origin, ...all.size };
  if (typeof at === "object") return at;
  const keep = (n: number, from: number, length: number, own: number) => Math.round(Math.max(from, Math.min(n, from + length - own)));
  const put = (x: number, y: number, area = room) => ({ ...size, x: keep(x, area.origin.x, area.size.width, size.width), y: keep(y, area.origin.y, area.size.height, size.height) });
  const middle = room.origin.x + (room.size.width - size.width) / 2;
  if (at === "notch") {
    const notch = screen.cutouts[0];
    return put(notch ? notch.origin.x + (notch.size.width - size.width) / 2 : all.origin.x + (all.size.width - size.width) / 2, all.origin.y, all);
  }
  if (at === "bottom") return put(middle, room.origin.y + room.size.height - size.height - gap);
  if (at === "center") return put(middle, room.origin.y + (room.size.height - size.height) / 2);
  if (at === "top" || !spot) return put(middle, room.origin.y + gap);
  if (spot.kind === "window") return put(spot.x + (spot.width - size.width) / 2, spot.y + spot.height - size.height - 40);
  // 光标下面放不下就放上面
  const below = spot.y + spot.height + gap;
  return put(spot.x, below + size.height > room.origin.y + room.size.height ? spot.y - size.height - gap : below);
}

/** 窗口比内容大，内容靠哪边，变长变短时才不会跳。 */
const SIDE: Record<string, object> = {
  top: { alignItems: "center" }, notch: { alignItems: "center" }, bottom: { alignItems: "center", justifyContent: "flex-end" }, center: { alignItems: "center", justifyContent: "center" },
};

let count = 0;
const open = new Map<number, { covers: boolean; escape: () => void; arrange: () => Promise<void> }>();
const tellAtlas = () => post("overlay.count", { open: open.size, covers: [...open.values()].filter((one) => one.covers).length });
let watching = false;
/** 插拔屏幕、换分辨率，全部重新摆。第一次用到才开始看。 */
/** 铺着的壁纸，屏幕变了要重铺。 */
const relay = new Set<() => Promise<void>>();
function watchScreens(): void {
  if (watching) return;
  watching = true;
  let first = true;
  effect(() => {
    displays();
    if (first) first = false;
    else untracked(() => {
      open.forEach((one) => void one.arrange());
      relay.forEach((lay) => void perform(lay));
    });
  });
}
host.on("escape", () => [...open.values()].filter((one) => one.covers).forEach((one) => one.escape()));

export type Wallpaper = { url: string } | { /** 视频在哪。 */ path: string };

export const overlay = {
  /** 在屏幕上放一块自己画的，不抢键盘。返回的能换地方、能关。 */
  open(view: (screen: Display) => JSX.Element, options: OverlayOptions): Overlay {
    const id = ++count;
    let at = options.at;
    let over = false;
    const ends: (() => void)[] = [];
    const shown = new Map<string, WindowRef>();
    const whole = () => at === "cover" || at === "desktop" || (typeof at === "object" && "under" in at);
    const size = options.size ?? { width: 420, height: 120 };
    const covers = at === "cover" && !options.through;
    /** NSH 做不到的几样交给 Atlas。先用随机的标题认出窗口，再换成能读的。 */
    const settle = async (ref: WindowRef, name: string) => {
      const extra = at === "desktop" ? { desktop: true } : typeof at === "object" && "under" in at ? { under: at.under } : options.follow ? { follow: [options.follow.x, options.follow.y] } : undefined;
      if (extra) {
        ref.set({ title: name });
        const done = await call<boolean>("overlay.place", { window: name, ...extra });
        if (!done && options.follow) chase(ref);
      }
    };
    const chase = (ref: WindowRef) => {
      const timer = setInterval(() => void spotOf("pointer").then((spot) => { if (spot && !over) ref.setBounds({ origin: { x: spot.x + options.follow!.x, y: spot.y + options.follow!.y } }); }), 16);
      ends.push(() => clearInterval(timer));
    };
    const put = (screen: Display, spot: Spot | null) => {
      const { x, y, width, height } = boundsOf(at, screen, size, options.gap ?? 12, spot);
      const old = shown.get(screen.id);
      if (old) return void old.setBounds({ origin: { x, y }, size: { width, height } });
      const name = `overlay-${id}-${Math.random().toString(36).slice(2)}`;
      const ref = Window.open(() => (
        <View class={look().font} style={{ flex: 1, ...(whole() || typeof at === "object" ? {} : SIDE[at as string] ?? {}) }}>{view(screen)}</View>
      ), {
        id: name, kind: "overlay", title: options.follow || whole() ? name : options.title ?? "", defaultPosition: { x, y }, defaultSize: { width, height },
        pointerEvents: options.through || at === "desktop" ? "none" : covers ? "auto" : "box-none", capture: !options.shy, focusable: options.keys ?? false,
        // 盖满屏幕的不让 Atlas 跑到最前面：那样别的应用全屏时会看不到它，收起以后用户也回不到原来的应用
        activate: (options.keys ?? false) && !covers,
        level: typeof at === "object" && "under" in at ? "normal" : options.high ?? covers ? "screenSaver" : "aboveDock",
      });
      shown.set(screen.id, ref);
      ref.on("close", () => { if (shown.get(screen.id) === ref) shown.delete(screen.id); });
      void settle(ref, name).catch((error: unknown) => console.warn(String(error)));
    };
    /** 摆好每一块屏上的；屏幕少了，那上面的关掉。 */
    const arrange = async () => {
      const spot = at === "caret" || at === "pointer" || options.screens !== "all" ? await spotOf(at === "caret" ? "caret" : "pointer") : null;
      if (over) return;
      const all = untracked(displays);
      const wanted = options.screens === "all" ? all : [all.find((one) => (spot ? inside(one, spot) : one.primary)) ?? all[0]!];
      for (const [key, ref] of [...shown]) if (!wanted.some((one) => one.id === key)) { shown.delete(key); ref.close(); }
      for (const screen of wanted) put(screen, at === "caret" || at === "pointer" ? spot : null);
      if (options.keys) shown.values().next().value?.focus();
    };
    const close = () => {
      if (over) return;
      over = true;
      open.delete(id);
      tellAtlas();
      for (const ref of [...shown.values()]) ref.close();
      shown.clear();
      for (const run of ends.splice(0)) run();
    };
    open.set(id, { covers, escape: close, arrange });
    tellAtlas();
    watchScreens();
    void perform(arrange);
    return {
      move: (next) => { at = next; return arrange(); },
      close,
      onClose: (run) => void (over ? run() : ends.push(run)),
    };
  },
  /** 一小条提示，不收点击，过一会儿自己没。再说一句就换掉上一句，不会叠起来。只有 Mac。 */
  hint: (text: string, options: { at?: "pointer" | "top" | "bottom"; size?: number; seconds?: number } = {}) => call<true>("overlay.hint", { text, ...options }),
  /** 只让最前面的窗口亮着，别的压暗；`dark` 是 0 到 1。返回关掉用的。只有 Mac。 */
  dim: (dark: number, onEnd?: (why: string) => void) => listen<true>("overlay.dim", { dark }, () => {}, onEnd),
  /** 指针边上一圈光、点一下荡开一圈、指针以外压暗。由 Atlas 跟着指针画，不经过脚本。用 `set` 换样子。只有 Mac。 */
  pointer: (look: PointerLook, onEnd?: (why: string) => void): Promise<Showing<PointerLook>> => listen("overlay.pointer", look, () => {}, onEnd),
  /**
   * 按住 `⌘` 等一下，列出当前应用和系统的全部快捷键，点一条就执行。用户按了什么、菜单里有什么都不告诉工具。
   * 叫它就停，`set` 换设置。系统没给“辅助功能”权限时会带用户去开。要 `overlay.shortcuts`，同时只有一份，只有 Mac。
   */
  shortcuts: async (options: ShortcutOptions, onEnd?: (why: string) => void): Promise<Showing<ShortcutOptions>> => showing(await listen("overlay.shortcuts", { now: options }, heardAccess, onEnd)),
  /** 盖一层，用户直接在屏幕上画，按 `Esc` 收起，什么都不存。`onClose` 没有 `why` 就是用户收起的。要 `overlay.cover`，只有用户刚用过这个工具才行。只有 Mac。 */
  draw: (onClose?: (why?: string) => void): Promise<() => void> => listen("overlay.draw", {}, () => {}, closed(onClose)),
  /**
   * 桌面最底层放网页或视频，图标还在上面。`pick` 说每块屏放什么，插拔屏幕时会再问一次。返回关掉用的。只有 Mac。
   * `battery` 是用电池时停住；被窗口整个盖住时总会停。`onProblem` 是网页打不开，好了给 `null`。有网页的还要 `network.any`。
   */
  async wall(pick: (screen: Display) => Wallpaper | null, options: { battery?: boolean; onProblem?: (why: string | null) => void } = {}, onEnd?: (why: string) => void): Promise<() => void> {
    let stop: (() => void) | undefined;
    let over = false;
    const lay = async () => {
      const walls = untracked(displays).flatMap((screen) => { const what = pick(screen); return what ? [{ ...screen.bounds.origin, ...what }] : []; });
      const old = stop;
      const next = walls.length ? await listen<{ problem?: string | null }>("overlay.wall", { walls, battery: options.battery ?? true }, (said) => { if (said.problem !== undefined) options.onProblem?.(said.problem); }, (why) => { if (!over) onEnd?.(why); }) : undefined;
      // 新的铺好了才收旧的，中间不露底
      if (old) setTimeout(old, next ? 600 : 0);
      if (over) next?.();
      else stop = next;
    };
    await lay();
    relay.add(lay);
    watchScreens();
    return () => { over = true; relay.delete(lay); stop?.(); };
  },
  /** 正在打字的光标，或者指针在哪；取不到光标给最前面的窗口。 */
  spot: spotOf,
};
export interface ShortcutOptions {
  /** 按住几秒出来，0 是不出来。 */
  hold: number;
  /** 连按两下 `⌘` 并按住才出来，不用等 `hold` 那么久。 */
  double?: boolean;
  /** 每个应用放在最前面的几条：应用的编号，和从菜单名写到底的名字，例如 `文件 › 存储`。 */
  pins?: Record<string, string[]>;
}
export interface PointerLook {
  /** 默认有光圈、点了荡开，没有聚光灯。 */
  halo?: boolean;
  spot?: boolean;
  ripple?: boolean;
  /** 光圈的半径，默认 24。聚光灯是它的四倍。 */
  size?: number;
  color?: "yellow" | "red" | "blue" | "white";
}

/** 悬浮窗里的一条：毛玻璃底、圆角，颜色跟着工具的样子。 */
export function Tip(props: { children: JSX.Element | JSX.Element[]; testID?: string }) {
  return (
    <View testID={props.testID} style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 8, paddingLeft: 14, paddingRight: 10, borderRadius: 14, overflow: "hidden", glassEffect: "regular", backdropFilter: "blur(30px)", backgroundColor: colors().fill }}>
      {props.children}
    </View>
  );
}
