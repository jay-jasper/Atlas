// 别的应用的菜单，和菜单栏右边的图标：列出来，替用户点其中一项。列要 `elements.read`，点要 `elements.press`。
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

export const elements = {
  /** 一个应用的全部菜单，不写 `pid` 就是用户正在用的那个。`keys` 是只要有快捷键的。应用没反应会抛错。 */
  menus({ pid, keys }: { pid?: number; keys?: boolean } = {}): Job<AppMenus> {
    const asked = job<AppMenus>("elements.menus", { pid, keys });
    const done = asked.then((got) => ({ ...got, items: got.items.map((one) => ({ ...one, pid: got.pid })) }));
    return Object.assign(done, { stop: asked.stop });
  },
  /** 菜单栏右边的图标。同时问每个应用，先答的先给；0.3 秒不回应的跳过，最后返回是哪几个。 */
  trays: (heard: (some: Tray[]) => void): Job<{ pid: number; name: string }[]> => job("elements.trays", {}, { onSay: (some) => heard(some as Tray[]) }),
  /** 系统自己的快捷键，用户改过的照改过的写，关掉的不列。交给 `press` 就替用户按。只有 Mac。 */
  shortcuts: () => job<SystemShortcut[]>("elements.shortcuts", {}),
  /** 替用户点。菜单已经变了、名字对不上就不点，抛错。存着的图标 `pid` 写 0，按 `app` 和名字找。先收起自己的面板再点，应用才收得到。 */
  press: (one: AppMenuItem | Tray | SystemShortcut) => "id" in one ? job<true>("elements.pressShortcut", { id: one.id }) : job<true>("elements.press", "path" in one ? { pid: one.pid, path: one.path, title: one.titles.at(-1) } : { ...(one.pid ? { pid: one.pid } : {}), n: one.n, app: one.app, name: one.titles[1] ?? "" }),
};
