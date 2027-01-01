// 工具在菜单栏里自己的图标，Windows 上是任务栏右边的托盘。清单里写 `menuBar`，放不放由用户定；
// 右键菜单由工具自己排，最下面的设置、管理、移除由 Atlas 给。一个工具可以放好几个，见 `menuBar.icon`。
// 别的应用的图标用 `elements.trays` 读、`elements.press` 点。
import { host, type JSX, platform, signal, View } from "nsh";
import { Window, type WindowRef } from "nsh/desktop";
import { page } from "./Desk";
import { look, post } from "./host";
import { perform } from "./tool";

/** 系统在深浅两种菜单栏上各有一种的颜色，或者自己定一个 `#rrggbb`。 */
export type BarColor = "red" | "orange" | "yellow" | "green" | "blue" | "purple" | "gray" | `#${string}`;

/** 图标里从左到右排的东西。Windows 上只有一个小方块，画得下一样，见 `BarContent.small`。 */
export type BarPart = {
  /** 只把这一样画成红的。 */
  alert?: boolean;
  /** 这一样是什么颜色，不写跟菜单栏的字一样。 */
  color?: BarColor;
  /** 文字最宽会是什么，例如 `100%`。照它留地方，数字变长时左边别人的图标不动。 */
  wide?: string;
} & (
  /** 系统符号的名字，写 Mac 的；Windows 上换成意思最近的。 */
  | { symbol: string }
  /** 包里的线条图标。 */
  | { icon: string }
  /** 彩色图，不上色：包里的，或者 `data:image/png;base64,…`，最大 4 MB。 */
  | { image: string }
  | { text: string }
  /** 上下两行小字，例如上传和下载。 */
  | { lines: [string, string] }
  /** 一条曲线，每格 0 到 1，新的放最后；给几格就画几格宽，不够的自己在前面补 0。 */
  | { graph: number[] }
  /** 一根竖着的量条，0 到 1。 */
  | { meter: number }
  /** 一个圆环，0 到 1。 */
  | { ring: number }
);

export interface BarContent {
  /** 不写就只有工具的图标。 */
  parts?: BarPart[];
  /** 鼠标停着时写的，也念给读屏软件。只有图形的一定要写。 */
  tip?: string;
  /** 要用户马上看一眼，整个画成红的。 */
  alert?: boolean;
  /** 按住图标往下拖有用，用 `onDrag` 收。只有 Mac 有。 */
  drag?: boolean;
  /** 只放得下一个小方块时（Windows）画哪一样。不写就挑最要紧的：要看一眼的、量出来的、很短的字、符号。 */
  small?: BarPart;
  /** 正在忙：图标换成转着的圆环。 */
  busy?: boolean;
  /** 工具停了也留着这样，例如写着今天的日期。不写就回到只有图标。 */
  keep?: boolean;
}

/** 右键菜单里的一项：命令的编号，或者 `"-"` 是分隔线，或者写细一点。清单的 `menuBar.menu` 也这样写。 */
export type BarItem = string | {
  /** 不写用命令的名字。只有名字的是一组的小标题。 */
  title?: string;
  /** 名字下面一行小字。 */
  note?: string;
  /** 系统符号的名字。 */
  symbol?: string;
  /** 包里的线条图标。 */
  icon?: string;
  /** 彩色图，不上色：包里的，或者 `data:image/png;base64,…`。 */
  image?: string;
  /** 前面打勾。 */
  on?: boolean;
  /** 灰的，点不了。 */
  off?: boolean;
  /** 只在这些系统上有，例如 `["macos"]`。不写就是都有。 */
  platforms?: ("macos" | "windows")[];
  /** 点了运行这条命令，用户给它设的快捷键会写在右边。 */
  command?: string;
  /** 带给命令的文字，在 `run(input)` 的 `input.text` 里收。 */
  text?: string;
  /** 点了告诉 `menuBar.onItem`。 */
  id?: string;
  /** 子菜单，里面还能再有。 */
  items?: BarItem[];
};

/** 运行时加的一个图标，和清单 `menuBar.more` 里的写法一样。 */
export interface BarIcon {
  /** 自己起的编号，小写字母、数字和横线。 */
  id: string;
  /** 在“菜单栏图标”页里叫什么。 */
  title: string;
  /** 包里的线条图标，没给内容时画它。不写用主图标的。 */
  icon?: string;
  note?: string;
  /** 左键点了运行哪条命令。不写就告诉 `onPress`，或者打开 `panel`。 */
  command?: string;
  menu?: BarItem[];
  /** 还要收什么。写了才收得到 `onScroll`、`onMiddle`、`onDrop`。 */
  hears?: ("scroll" | "middle" | "drop")[];
}

interface Place { x: number; y: number; width: number; height: number }
interface Spot { icon: Place; screen: Place }
interface Panel { view: () => JSX.Element; width: number }
/** 这几样按图标分，主图标的编号是空的。 */
const last = new Map<string, Spot>();
const panels = new Map<string, Panel>();
const menus = new Map<string, string>();
const pressed = new Map<string, () => unknown>();
/** 同时只开一个小窗。 */
let open: { which: string; window: WindowRef } | undefined;
/** 点图标会先让小窗失去焦点关掉，紧跟着的那次点击不能又把它打开。 */
let closed = { which: "", at: 0 };
const AGAIN_MS = 250;
const showing = signal<string | null>(null);

/** 小窗放哪：挨着图标，不出屏幕。任务栏在下面、左边、右边也行。 */
export function placeBy({ icon, screen }: Spot, width: number, height: number): { x: number; y: number } {
  const into = (v: number, from: number, to: number) => Math.max(Math.min(v, to), from);
  const [across, down] = [icon.x + icon.width / 2, icon.y + icon.height / 2];
  const x = into(across - width / 2, screen.x + 8, screen.x + screen.width - width - 8);
  // 任务栏竖着放的，小窗在它旁边，不用上下让开
  const beside = across < screen.x || across > screen.x + screen.width;
  const up = down > screen.y + screen.height / 2;
  const y = beside ? down - height / 2 : up ? icon.y - height - 6 : icon.y + icon.height + 6;
  return { x, y: into(y, screen.y + (beside || up ? 8 : 0), Math.max(screen.y + screen.height - height - 8, screen.y)) };
}

function toggle(which: string, spot: Spot): void {
  const old = open;
  if (old) {
    open = undefined; // 关掉要等一下才有消息，别的图标的小窗不用等它
    showing.set(null);
    old.window.close();
    if (old.which === which || !panels.has(which)) post("ui.window", { bar: true, open: false });
    if (old.which === which) return;
  } else if (closed.which === which && Date.now() - closed.at < AGAIN_MS) return;
  show(which, spot);
}
function show(which: string, spot: Spot): void {
  const panel = panels.get(which);
  if (!panel || open) return;
  const { view, width } = panel;
  const ref = Window.open(
    () => (
      <View
        class={look().font}
        onLayout={({ bounds }) => { const to = placeBy(spot, width, bounds.size.height); if (to.y < spot.icon.y) ref.setBounds({ origin: to }); }}
        style={{ borderRadius: 14, overflow: "hidden", backgroundColor: page().panel, boxShadow: `0 0 0 1px ${page().shore}`, maxHeight: spot.screen.height - 16 }}
      >
        {view()}
      </View>
    ),
    {
      id: "menubar", kind: "panel", frame: "none", transparent: true, shadow: true, resizable: false, closeOnBlur: true, closeOnEscape: true, sizeToContent: "height", level: "floating",
      defaultSize: { width, height: 320 }, defaultPosition: placeBy(spot, width, 320),
    },
  );
  const mine = { which, window: ref };
  open = mine;
  showing.set(which);
  post("ui.window", { bar: true, open: true });
  ref.on("close", () => {
    closed = { which, at: Date.now() };
    if (open !== mine) return;
    open = undefined;
    showing.set(null);
    post("ui.window", { bar: true, open: false });
  });
  ref.focus();
}
host.on("bar", (event) => {
  const { which = "", ...spot } = event as unknown as Spot & { which?: string };
  last.set(which, spot);
  void perform(() => (panels.has(which) ? toggle(which, spot) : pressed.get(which)?.()));
});

/** 收一件和某个图标有关的事。 */
const hear = <T,>(name: string, which: string, run: (event: T) => unknown) =>
  host.on(name, (event) => {
    const it = event as T & { which?: string };
    if ((it.which ?? "") === which) void perform(() => run(it));
  });

function iconOf(which: string) {
  return {
    /** 用户把它放出来了没有。没放就不用算内容。 */
    on: () => (which ? (look().bars ?? []).includes(which) : look().bar),
    /** 放出来或者收起来。放出来只在用户刚用过这个工具时有效，例如他点了你界面里的开关。 */
    place: (on: boolean) => post("menuBar.place", { which, on }),
    /** 换掉图标里的内容。工具停了会回到只有图标，写了 `keep` 的除外。 */
    set: (content: BarContent) => post("menuBar.set", { ...content, ...(which && { which }) }),
    /** 换掉右键菜单里自己的那一段。没事停下时留着，点了会再启动你；用户停用、工具出错了才回到清单里写的 `menu`。 */
    menu(items: BarItem[]): void {
      const next = JSON.stringify(items);
      if (next !== menus.get(which)) post("menuBar.menu", { items, ...(which && { which }) });
      menus.set(which, next);
    },
    /** 左键点开的小窗，高度跟着内容走。清单里没写 `command` 的才用。 */
    panel: (view: () => JSX.Element, options: { width?: number } = {}) => void panels.set(which, { view, width: options.width ?? 320 }),
    /** 小窗开着没有。开着才需要勤快地更新。 */
    open: () => showing() === which,
    /** 收起小窗，例如点了里面的“打开大窗口”。 */
    close: () => void (open?.which === which && open.window.close()),
    /** 左键点了。有 `panel` 或者清单里写了 `command` 的不用。 */
    onPress: (run: () => unknown) => void pressed.set(which, run),
    /** 按住图标往下拖：`down` 是拖了多少点，`done` 是松手了。边拖边用 `set` 把会得到什么写在图标旁。只有 Mac 有。 */
    onDrag: (run: (down: number, done: boolean) => unknown) =>
      hear<{ down: number; done: boolean; place?: Spot | null }>("barDrag", which, ({ down, done, place }) => {
        if (place) last.set(which, place);
        return run(down, done);
      }),
    /** 在图标上滚：往上是正的，一格是 1。清单 `hears` 里要有 `scroll`。 */
    onScroll: (run: (steps: number) => unknown) => hear<{ steps: number }>("barScroll", which, ({ steps }) => run(steps)),
    /** 中键点了。清单 `hears` 里要有 `middle`。 */
    onMiddle: (run: () => unknown) => hear("barMiddle", which, run),
    /** 文件拖到图标上松手了，给的位置马上就能读。清单 `hears` 里要有 `drop`。只有 Mac 有。 */
    onDrop: (run: (files: string[]) => unknown) =>
      hear<{ files: string[]; place?: Spot | null }>("barDrop", which, ({ files, place }) => {
        if (place) last.set(which, place);
        return run(files);
      }),
    /** 拖完松手以后打开小窗，例如问一句名字。别的时候让用户自己点。 */
    show: () => void (last.has(which) && show(which, last.get(which)!)),
    /** 用户点了右键菜单里你写了 `id` 的一项。 */
    onItem: (run: (id: string) => unknown) => hear<{ id: string }>("barItem", which, ({ id }) => run(id)),
  };
}

const MAC_ONLY = ["wide", "drag", "drop"];
/** 直接用是主图标，别的用 `menuBar.icon(编号)`，用法一样。 */
export const menuBar = {
  ...iconOf(""),
  /** 清单 `menuBar.more` 里写的、或者 `more` 加的一个图标。 */
  icon: iconOf,
  /** 运行时加图标，例如用户挑的每样一个。给的是全部，没再列的会拿掉；放不放还是由用户定，或者用 `place`。 */
  more: (icons: BarIcon[]) => post("menuBar.more", { icons }),
  /** 这台电脑的菜单栏做不做得到：`wide` 是图标旁能写字、排好几样，`drag` 是按住往下拖，`drop` 是收文件。 */
  can: (what: "wide" | "drag" | "drop" | "scroll" | "middle") => platform.os === "macos" || !MAC_ONLY.includes(what),
};
