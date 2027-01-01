// Atlas 画好的两个浮在别的应用上面的东西：暂存架和刘海岛。跟着指针走、有动效，所以不由脚本画，工具只给内容和设置。要 `overlay`。刘海岛只有 Mac；暂存架两边都有，拖出去时 Mac 上按住 `⌘`、Windows 上按住 Shift 是移动。
import { call } from "./host";
import { listen } from "./job";

export interface ShelfSettings {
  /** 拖着东西晃几下就出现。不用另外的权限。 */
  shake: boolean;
  /** 拖出去以后还留在架子上。 */
  keep: boolean;
}
export interface ShelfNews {
  /** 架子上现在有几件。 */
  count?: number;
  /** 用户刚拖进来的文件，算他亲手交给这个工具的，能直接读。 */
  handed?: string[];
  /** 出了什么问题，用 `why()` 写成话。 */
  problem?: string;
}
export interface Shelf {
  set: (settings: ShelfSettings) => Promise<unknown>;
  /** 出来或者收起。这个和 `add` 都只有用户刚用过这个工具才行。 */
  toggle: () => Promise<unknown>;
  /** 放上去，再给用户看。文件要是这个工具能读的。 */
  add: (what: { files?: string[]; text?: string }) => Promise<unknown>;
  /** 清空，原来的文件不动。 */
  clear: () => Promise<unknown>;
  close: () => void;
}
/**
 * 暂存架：一个能拖进拖出的小窗，收文件、文字、网址和图片。上面有什么由 Atlas 记着，工具重开以后还在。
 * 一个工具一个，再开就换掉原来的。
 */
export async function openShelf(settings: ShelfSettings, heard: (news: ShelfNews) => void, onEnd?: (why: string) => void): Promise<Shelf> {
  const stop = await listen<ShelfNews>("shelf.open", { now: settings }, heard, onEnd);
  return {
    set: stop.set,
    toggle: () => call("shelf.toggle"),
    add: ({ files = [], text = "" }) => call("shelf.add", { paths: files, text }),
    clear: () => call("shelf.clear"),
    close: stop,
  };
}

/** 刘海岛上的一件事。时间都是 1970 年以来的毫秒，数字由 Atlas 自己走，不用每秒说一次。 */
export interface IslandItem {
  /** 编号一样就是同一件，更新时不挪地方。 */
  id: string;
  title: string;
  /** 第二行开头的小字，例如是哪个工具的；有图时不写。 */
  label?: string;
  note?: string;
  /** 0 到 1。 */
  progress?: number;
  /** 倒着数到什么时候，从什么时候起正着数。 */
  until?: number;
  since?: number;
  /** 在等用户，排最前、换颜色。 */
  waiting?: boolean;
  /** 不重要，排最后。 */
  quiet?: boolean;
  /** `data:image/…` 的小图，96 像素见方就够。 */
  image?: string;
  /** 最多三个。`symbol` 是系统符号的名字，写了就只画它。 */
  buttons?: { id: string; title: string; symbol?: string }[];
}
export interface IslandContent {
  /** 空的就藏起来。最多 20 件。 */
  items: IslandItem[];
  /** 鼠标停几秒展开；`null` 是点了才展开。 */
  wait: number | null;
}
export interface Island {
  /** 换成这些。 */
  set: (content: IslandContent) => Promise<unknown>;
  /** 展开并拿走键盘，再叫一次收起。只有用户刚用过这个工具才行。 */
  toggle: () => Promise<unknown>;
  close: () => void;
}
/**
 * 刘海两边的一条，鼠标停一下往下展开；没有刘海的屏幕放在最上面正中。别的应用全屏时自己让开。
 * `pressed` 是用户点了哪一件，按了上面的按钮会带上是哪个。刘海只有一个，后开的工具会换掉先开的，先开的收到 `onEnd`。
 */
export async function openIsland(content: IslandContent, pressed: (id: string, button?: string) => void, onEnd?: (why: string) => void): Promise<Island> {
  const stop = await listen<{ id: string; button?: string }>("island.open", { now: content }, ({ id, button }) => pressed(id, button), onEnd);
  return { set: stop.set, toggle: () => call("island.toggle"), close: stop };
}
