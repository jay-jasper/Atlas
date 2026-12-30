// 工具在菜单栏里自己的图标。清单里写 `menuBar`，放不放由用户定；右键菜单由工具自己排，最下面的设置、管理、移除由 Atlas 给。
import { host, type JSX, signal, View } from "nsh";
import { Window, type WindowRef } from "nsh/desktop";
import { page } from "./Desk";
import { look, post } from "./host";
import { perform } from "./tool";

/** 图标里从左到右排的东西，最多 6 样。 */
export type BarPart = {
  /** 只把这一样画成红的。 */
  alert?: boolean;
  /** 文字最宽会是什么，例如 `100%`。照它留地方，数字变长时左边别人的图标不动。 */
  wide?: string;
} & (
  /** 系统符号的名字。 */
  | { symbol: string }
  /** 包里的线条图标。 */
  | { icon: string }
  | { text: string }
  /** 上下两行小字，例如上传和下载。 */
  | { lines: [string, string] }
  /** 一条曲线，每格 0 到 1，新的放最后，最多 24 格；给几格就画几格宽，不够的自己在前面补 0。 */
  | { graph: number[] }
  /** 一根竖着的量条，0 到 1。 */
  | { meter: number }
);

export interface BarContent {
  /** 不写就只有工具的图标。 */
  parts?: BarPart[];
  /** 鼠标停着时写的，也念给读屏软件。只有图形的一定要写。 */
  tip?: string;
  /** 要用户马上看一眼，整个画成红的。 */
  alert?: boolean;
  /** 按住图标往下拖有用，用 `onDrag` 收。 */
  drag?: boolean;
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
  /** 前面打勾。 */
  on?: boolean;
  /** 灰的，点不了。 */
  off?: boolean;
  /** 点了运行这条命令，用户给它设的快捷键会写在右边。 */
  command?: string;
  /** 带给命令的文字，在 `run(input)` 的 `input.text` 里收。 */
  text?: string;
  /** 点了告诉 `menuBar.onItem`。 */
  id?: string;
  /** 子菜单，只能有一层。 */
  items?: BarItem[];
};

interface Place { x: number; y: number; width: number; height: number }
interface Spot { icon: Place; screen: Place }
/** 图标上次在哪，拖完要开小窗时用。 */
let last: Spot | undefined;
let panel: { view: () => JSX.Element; width: number } | undefined;
let open: WindowRef | undefined;
/** 点图标会先让小窗失去焦点关掉，紧跟着的那次点击不能又把它打开。 */
let closedAt = 0;
const AGAIN_MS = 250;
const showing = signal(false);
let menuNow = "";

function toggle(spot: Spot): void {
  if (open) return open.close();
  if (Date.now() - closedAt >= AGAIN_MS) show(spot);
}
function show({ icon, screen }: Spot): void {
  if (!panel || open) return;
  const { view, width } = panel;
  const x = Math.min(Math.max(icon.x + icon.width / 2 - width / 2, screen.x + 8), screen.x + screen.width - width - 8);
  const ref = Window.open(
    () => (
      <View class={look().font} style={{ borderRadius: 14, overflow: "hidden", backgroundColor: page().panel, boxShadow: `0 0 0 1px ${page().shore}`, maxHeight: screen.height - 16 }}>
        {view()}
      </View>
    ),
    {
      id: "menubar", kind: "panel", frame: "none", transparent: true, shadow: true, resizable: false, closeOnBlur: true, closeOnEscape: true, sizeToContent: "height", level: "floating",
      defaultSize: { width, height: 320 }, defaultPosition: { x, y: icon.y + icon.height + 6 },
    },
  );
  open = ref;
  showing.set(true);
  ref.on("close", () => {
    open = undefined;
    closedAt = Date.now();
    showing.set(false);
  });
  ref.focus();
}
host.on("bar", (event) => void perform(() => toggle(event as unknown as Spot)));

export const menuBar = {
  /** 用户把图标放出来了没有。没放就不用算内容。 */
  on: () => look().bar,
  /** 换掉图标里的内容。工具停了会回到只有图标。 */
  set: (content: BarContent) => post("menuBar.set", content),
  /** 换掉右键菜单里自己的那一段，一层最多 30 项。工具停了会回到清单里写的 `menu`。 */
  menu(items: BarItem[]): void {
    const next = JSON.stringify(items);
    if (next !== menuNow) post("menuBar.menu", { items });
    menuNow = next;
  },
  /** 左键点开的小窗，高度跟着内容走。清单里没写 `menuBar.command` 的才用。 */
  panel(view: () => JSX.Element, options: { width?: number } = {}): void {
    panel = { view, width: options.width ?? 320 };
  },
  /** 小窗开着没有。开着才需要勤快地更新。 */
  open: () => showing(),
  /** 收起小窗，例如点了里面的“打开大窗口”。 */
  close: () => open?.close(),
  /** 按住图标往下拖：`down` 是拖了多少点，`done` 是松手了。边拖边用 `set` 把会得到什么写在图标旁。 */
  onDrag: (run: (down: number, done: boolean) => unknown) =>
    host.on("barDrag", (event) => {
      const { down, done, place } = event as { down: number; done: boolean; place?: Spot | null };
      last = place ?? last;
      void perform(() => run(down, done));
    }),
  /** 拖完松手以后打开小窗，例如问一句名字。别的时候让用户自己点。 */
  show: () => void (last && show(last)),
  /** 用户点了右键菜单里你写了 `id` 的一项。 */
  onItem: (run: (id: string) => unknown) => host.on("barItem", (event) => void perform(() => run((event as { id: string }).id))),
};
