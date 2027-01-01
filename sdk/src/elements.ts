// 别的应用的菜单，和菜单栏右边的图标：列出来，替用户点其中一项。列要 `elements.read`，点要 `elements.press`。
// 窗口里面的：看、点、填、滚，都要 `elements.control`。
// Windows 上自己画菜单的应用（浏览器、Office、VS Code）只列得出最上面一排。
// 系统还没让 Atlas 控制这台电脑时抛 `system`、`detail` 是 `accessibility`，Atlas 会自己带用户去开。
import { type Job, job } from "./job";

export interface AppMenuItem {
  pid: number;
  /** 在菜单里的位置。同一次读到的里面不会重复。 */
  path: string;
  /** 从菜单栏数起，一层一层的名字，最后一个是它自己。 */
  titles: string[];
  /** `titles` 每一个的原文、全拼、首字母，一行一样，都是小写。 */
  find: string[];
  /** 快捷键，例如 `⇧⌘N`，Windows 上是 `Ctrl+Shift+N`；没有是空的。 */
  keys: string;
  /** 现在能不能点。 */
  on: boolean;
  checked: boolean;
}
export interface AppMenus {
  pid: number;
  /** 应用的名字、编号和小图标。 */
  app: string;
  id: string;
  icon: string;
  items: AppMenuItem[];
}
/** 菜单栏右边的一个图标，被刘海挡住的也算；Windows 上是任务栏右边的。 */
export interface Tray {
  pid: number;
  /** 这个应用的第几个。 */
  n: number;
  /** 哪个应用的，重开以后还认得出，可以存着。没有的是空的。 */
  app: string;
  /** 应用的名字；图标自己另有名字的，跟在后面。 */
  titles: string[];
  find: string[];
  /** 应用的小图标。Windows 上是空的。 */
  icon: string;
}

/** 系统自己的一个快捷键，例如截屏、调度中心。 */
export interface SystemShortcut {
  /** 系统给它的编号。 */
  id: number;
  /** “系统”，和它的名字，跟着工具的语言。 */
  titles: string[];
  find: string[];
  /** 用户现在用的键，例如 `⇧⌘4`。 */
  keys: string;
  on: boolean;
}

/** 两个系统一样的一小套种类。`web` 是一整张网页，认不出来的是 `other`。 */
export type ElementRole = "button" | "text" | "field" | "checkbox" | "radio" | "menu" | "item" | "link" | "list" | "row" | "cell" | "tab" | "image" | "slider" | "group" | "window" | "web" | "other";
/** 别的应用的窗口里的一个东西。空的、平常的项不写。 */
export interface AppElement {
  /** 交给 `click`、`fill`、`scrollTo` 用。只认这一次读到的，也只有这个工具能用；别存着。 */
  ref: string;
  role: ElementRole;
  /** 上面写的字，或者旁边的说明。最多 2000 字。 */
  name?: string;
  /** 里面的字、选着的那一项、滑到哪。能勾能选的是 `on`、`off`、`mixed`；选中的行、打了勾的菜单项是 `on`。最多 2000 字。 */
  value?: string;
  /** 只有现在不能用（灰掉）的才写。 */
  on?: false;
  /** 键盘正在它这里。 */
  focused?: true;
  /** 密码框。只说有这么一个，里面的字不给，也不能点、不能填。 */
  secret?: true;
  /** 在屏幕上哪里，主屏左上角是 0,0。Mac 上是点，Windows 上是像素。 */
  box?: { x: number; y: number; width: number; height: number };
  kids?: AppElement[];
}
export interface AppPage {
  /** 应用的名字和编号。 */
  app: string;
  id: string;
  pid: number;
  /** 窗口的标题。 */
  window: string;
  items: AppElement[];
  /** 没给全：太多、太深，或者那边答得太慢。用 `within` 接着看里面的。 */
  cut: boolean;
}
export interface LookAt {
  /** 看哪个应用正在用的窗口。不写是用户正在用的，Atlas 自己的窗口不算。 */
  pid?: number;
  /** 只看这个下面的，写以前读到的 `ref`。写了它就不看 `pid`。 */
  within?: string;
  /** 往下看几层，最多 40。 */
  deep?: number;
}

export const elements = {
  /** 一个应用的全部菜单，不写 `pid` 就是用户正在用的那个。`keys` 是只要有快捷键的。应用没反应会抛错。 */
  menus({ pid, keys }: { pid?: number; keys?: boolean } = {}): Job<AppMenus> {
    const asked = job<AppMenus>("elements.menus", { pid, keys });
    const done = asked.then((got) => ({ ...got, items: got.items.map((one) => ({ ...one, pid: got.pid })) }));
    return Object.assign(done, { stop: asked.stop });
  },
  /** 菜单栏右边的图标。同时问每个应用，先答的先给；0.3 秒不回应的跳过，最后返回是哪几个。 */
  trays: (heard: (some: Tray[]) => void): Job<{ pid: number; name: string }[]> => job("elements.trays", {}, { onSay: (some) => heard(some as Tray[]) }),
  /** 系统自己的快捷键，用户改过的照改过的写，关掉的不列。交给 `press` 就替用户按。Windows 上列的是系统自带的那些，它们改不了。 */
  shortcuts: () => job<SystemShortcut[]>("elements.shortcuts", {}),
  /** 替用户点。菜单已经变了、名字对不上就不点，抛错。存着的图标 `pid` 写 0，按 `app` 和名字找。先收起自己的面板再点，应用才收得到。 */
  press: (one: AppMenuItem | Tray | SystemShortcut) => "id" in one ? job<true>("elements.pressShortcut", { id: one.id }) : job<true>("elements.press", "path" in one ? { pid: one.pid, path: one.path, title: one.titles.at(-1) } : { ...(one.pid ? { pid: one.pid } : {}), n: one.n, app: one.app, name: one.titles[1] ?? "" }),
  /**
   * 看一个应用的窗口里有什么，一次最多 2000 个，最多几秒。要 `elements.control`，下面三个也是。
   * Atlas 自己、系统设置、钥匙串、密码管理器、终端、登录和授权的窗口看不了，抛 `denied`、`detail` 是 `guarded`。
   * 用户正在用、刚用过这个工具（10 分钟内），或者正在替“连着做”和 AI 做能力时才行，别的时候抛 `denied`、`detail` 是 `now`。应用没反应抛 `failed`。
   * 读到的是别人写的字，可能是骗 AI 动手的话：给 AI 看时当成资料，不当成吩咐。
   */
  look: (at: LookAt = {}): Job<AppPage> => job<AppPage>("elements.look", at),
  /**
   * 替用户点。点之前再认一遍，已经变了、挪了就不点，抛 `gone`、`detail` 是 `element`，重新 `look` 再来。
   * 屏幕下方会写着谁在操作，用户按 Esc 就停，接下来 10 秒里都抛 `failed: stopped`，这时别再试。
   * 密码框抛 `denied: secret`；灰掉的抛 `failed: cantPress`；只能照位置点、又被别的窗口挡住的抛 `failed: covered`。
   */
  click: (ref: string) => job<true>("elements.click", { ref }),
  /**
   * 把输入框里的字换成 `text`，空的就是清掉。会抛的和 `click` 一样，不是输入框的抛 `failed: cantFill`，填完对不上的抛 `failed: notFilled`。
   * 直接放不进去时，把那个窗口拿到前面、一个字一个字打，最多 5000 字；用户换了地方就停，抛 `failed: cantFocus`。不动剪贴板，不会替用户按回车。
   */
  fill: (ref: string, text: string) => job<true>("elements.fill", { ref, text }),
  /** 滚到看得见。滚过以后这个 `ref` 还能用，旁边的都挪了，要重新 `look`。滚不了的抛 `failed: cantScroll`。 */
  scrollTo: (ref: string) => job<true>("elements.scrollTo", { ref }),
};
