// 移动别的应用的窗口，要 `windows.control`。换窗口的面板、程序坞预览由 Atlas 画，各要一项自己的权限。
import { host } from "nsh";
import { showing } from "./audio";
import { call } from "./host";
import { job, listen, type Showing } from "./job";
import { heardAccess } from "./program";

/** 左、上、宽、高。 */
export type Rect = [number, number, number, number];

export interface FrontWindow {
  id: number;
  /** 应用的编号，例如 `com.apple.Notes`。 */
  app: string;
  /** 应用的名字。 */
  name: string;
  /** 单位是点，主屏左上角为原点。 */
  bounds: Rect;
  /** 在第几块屏。 */
  screen: number;
  /** `area` 是去掉菜单栏和程序坞的部分。 */
  screens: { frame: Rect; area: Rect }[];
}

export interface Moved {
  before: Rect;
  /** 移动后读回来的真实位置。 */
  bounds: Rect;
  /** 想要的位置。 */
  target: Rect;
}

/** 屏幕的比例，或者确切的位置。 */
export type Place = { frame: Rect; gap?: number; margin?: number; screen?: number } | { bounds: Rect };

/** 屏幕的四条边和四个角。 */
export type Edge = "left" | "right" | "top" | "bottom" | "topLeft" | "topRight" | "bottomLeft" | "bottomRight";

export interface Snapping {
  /**
   * 拖到哪条边、哪个角就放到哪；空的就是关掉。`part` 是只管这条边的一截，从左或从上算的几分之几，例如 `[0, 0.5]`；不写是整条。
   * 角上没写的，按碰到的那条边算。两块屏之间的边也算，指针停一下才出预览。
   */
  zones: { at: Edge; part?: [from: number, to: number]; frame: Rect }[];
  gap: number;
  margin: number;
  /** 不管的应用。 */
  ignore: string[];
  /** 甩窗口：按住 `⌃⌥` 朝一个方向移动指针。写每个方向放到哪；空的就是关掉。 */
  throw?: Partial<Record<Direction, Rect>>;
  /** 标题栏上两指轻扫：左右半屏、上铺满、下最小化。 */
  swipe?: boolean;
  /** 按住这些键在窗口任意处拖动，例如 `cmd+ctrl`；右键拖动改大小。空的就是关掉。 */
  drag?: string;
  /** 并排放好的两个窗口，拖中间的边时一起变。 */
  link?: boolean;
  /** 窗口拖到屏幕正中附近时画出中线，松手对准。 */
  center?: boolean;
  /** 按住 `⇧` 拖窗口时能放进的几块，用屏幕的比例写。 */
  areas?: Rect[];
  /** 用户按住 `⌃⌥` 不动时告诉 `onHold`。读屏软件开着时不会来。 */
  hold?: boolean;
}

/** 用手势放好的一个窗口。没放成就只有 `error`。 */
export interface Snapped extends Partial<Moved> {
  id: number;
  /** 拖到边缘或自己的几块里、甩、轻扫、跟着旁边的窗口一起变，还是对准了屏幕正中。 */
  by?: "edge" | "throw" | "swipe" | "link" | "center";
  error?: string;
}

export type Direction = "left" | "right" | "top" | "bottom" | "topLeft" | "topRight" | "bottomLeft" | "bottomRight";

/** 屏幕上的一个窗口，最前面的在最前。 */
export interface OpenWindow {
  id: number;
  app: string;
  name: string;
  title: string;
  bounds: Rect;
  screen: number;
}

/** 全部窗口里的一个，别的桌面上的、收着的也算。 */
export interface SomeWindow {
  id: number;
  /** 应用的编号和名字。 */
  app: string;
  name: string;
  /** 没有标题是空的。系统没让 Atlas 录屏时，别的桌面上的读不到。 */
  title: string;
  /** 应用的小图标。 */
  icon: string;
  /** 就在眼前、应用隐藏了、最小化了、在别的桌面、全屏；`empty` 是开着却没有窗口的应用，切过去就是打开它。Windows 上只有 `here`、`minimized`、`away`。 */
  spot: "here" | "hidden" | "minimized" | "away" | "full" | "empty";
  /** 标题和应用名的原文、全拼、首字母，一行一样，都是小写。 */
  find: string;
}
/** 面板的颜色，写 `#rrggbb` 或 `#rrggbbaa`。不写就跟系统一样。 */
export interface PanelSkin {
  panel: string;
  text: string;
  sub: string;
  /** 选中那一张的底色和边。 */
  selected: string;
  accent: string;
  dark: boolean;
}
export interface SwitcherOptions {
  /** 按住哪个键再按 Tab。`cmd` 代替系统自己的 `⌘Tab`；Windows 上 `alt` 代替系统的 Alt+Tab，`cmd` 是 Win+Tab；面板没开着、正在输密码时，还是系统的。 */
  key: "alt" | "cmd";
  /** 不列的应用。 */
  ignore?: string[];
  /** 这些应用全屏时不接，把键让给它们，例如远程桌面。 */
  yield?: string[];
  /** 也列别的桌面和全屏的，默认列。 */
  away?: boolean;
  /** 也列开着却没有窗口的应用，默认列。只有 Mac。 */
  bare?: boolean;
  /** 鼠标指到就选中，默认是。 */
  point?: boolean;
  skin?: PanelSkin;
}
export interface DockOptions {
  /** 鼠标停在图标上，列出那个应用的窗口。 */
  peek?: boolean;
  /** 再点一次前面那个应用的图标，就把它藏起来。 */
  again?: boolean;
  ignore?: string[];
  away?: boolean;
  skin?: PanelSkin;
}

export const windows = {
  /**
   * 按住 `⌥` 或 `⌘` 按 Tab 换窗口：列窗口、小图、打字筛选、关掉，都由 Atlas 做。窗口叫什么、用户打了什么都不告诉工具，还记得上次打这几个字选了谁。
   * 叫它就停，`set` 换设置。系统没给“辅助功能”权限时会带用户去开，开了就接着。小图要系统让 Atlas 录屏，见 `screen.access`。
   * 要 `windows.switcher`，同时只有一份。Windows 上最前面是管理员身份的窗口时，出来的是系统自己的。
   */
  switcher: async (options: SwitcherOptions, onEnd?: (why: string) => void): Promise<Showing<SwitcherOptions>> => showing(await listen("windows.switcher", { now: options }, heardAccess, onEnd)),
  /** 鼠标停在程序坞图标上列出它的窗口、再点一次就隐藏，两样各自开。指着谁不告诉工具。叫它就停，`set` 换设置。要 `windows.dock`，只有 Mac。 */
  dock: async (options: DockOptions, onEnd?: (why: string) => void): Promise<Showing<DockOptions>> => showing(await listen("windows.dock", { now: options }, heardAccess, onEnd)),
  /** 列一次全部窗口，最近用过的在前，给自己画单子用。最多等 1.5 秒，没回话的应用先跳过。要 `windows.control`。 */
  all: (options: { ignore?: string[]; away?: boolean; bare?: boolean } = {}) => job<SomeWindow[]>("windows.all", options),
  /** 切到 `all` 里的一个，在别的桌面就换过去。先收起自己的面板。要 `windows.control`。 */
  go: (id: number) => job<true>("windows.go", { id }),
  /** 关掉 `all` 里的一个。没存的应用会自己问；别的桌面上的关不了，抛错。要 `windows.control`。 */
  close: (id: number) => job<true>("windows.close", { id }),
  /** 用户正在用的窗口。 */
  front: () => call<FrontWindow>("windows.front"),
  /** 挪一个窗口。 */
  move: (id: number, to: Place) => call<Moved>("windows.move", { id, ...to }),
  /** 所有屏幕上能看到的普通窗口。 */
  list: () => call<OpenWindow[]>("windows.list"),
  /** 接着的屏幕，顺序和 `front().screens` 一样。`id` 拔了再插也不变。 */
  screens: () => call<{ id: string; frame: Rect; area: Rect }[]>("windows.screens"),
  /** 屏幕插拔、换了排列，停下来 2 秒以后说一次。先叫过一次 `screens` 才会来。 */
  onScreens: (done: () => void) => host.on("windows.screens", () => done()),
  /** 按应用的编号在后台打开，不抢到前面；已经开着就什么都不做。没装返回 `false`。Windows 上总是 `false`。 */
  open: (app: string) => call<boolean>("windows.open", { app }),
  /** 应用的图标，能直接当图片地址用。没找到的不在里面。 */
  icons: (apps: string[]) => call<Record<string, string>>("windows.icons", { apps }),
  /** 进入或退出全屏。 */
  fullScreen: (id: number) => call("windows.fullScreen", { id }),
  /** 放到最前面。 */
  raise: (id: number) => call("windows.raise", { id }),
  /** 最小化。 */
  minimize: (id: number) => call("windows.minimize", { id }),
  /** 一直浮在别的窗口上面；不写 `on` 就换成相反的。返回现在是不是。只有 Windows 有。 */
  onTop: (id: number, on?: boolean) => call<{ on: boolean }>("windows.onTop", { id, on }),
  /** 收到屏幕边外，只露一条；已经收起的就放回来。不写 `left` 就收到近的那边。 */
  stash: (id: number, left?: boolean) => call<{ stashed: boolean }>("windows.stash", { id, left }),
  /** 全部放回来，返回放回了几个。 */
  unstash: () => call<number>("windows.unstash", {}),
  /** 在 `area` 里画出格子让用户拖一块，返回占 `area` 的比例；没选是 `null`。 */
  grid: (area: Rect, columns: number, rows: number) => call<Rect | null>("windows.grid", { area, columns, rows }),
  /** 在 `area` 里列出同一块屏上的其他窗口（不算 `id`），返回用户选的；没选是 `null`。 */
  assist: (id: number, area: Rect) => call<number | null>("windows.assist", { id, area }),
  /** 拖到屏幕边缘时贴靠。Atlas 画预览、移动，结果交给 `onSnapped`。 */
  snap: (rules: Snapping) => call("windows.snap", rules),
  /** 用户拖着窗口贴了边，放到了哪。 */
  onSnapped: (done: (result: Snapped) => void) =>
    host.on("windows.snapped", (event) => done(event as unknown as Snapped)),
  /** `snap` 里写了 `hold` 才有：按住 `⌃⌥` 0.8 秒没动是 `true`，松开、动了指针、按了别的键是 `false`。 */
  onHold: (done: (on: boolean) => void) => host.on("windows.hold", (event) => done((event as { on: boolean }).on)),
  /** `systemSnap` 是 macOS 自己的贴靠开着没有；开着时 Atlas 的不动。 */
  status: () => call<{ allowed: "all" | "some" | "none"; systemSnap: boolean }>("windows.status"),
  /** 打开系统设置里管贴靠的那一页。 */
  openTiling: () => call("windows.openTiling"),
};
