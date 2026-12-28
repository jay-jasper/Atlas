// 装了哪些工具、有哪些命令、首页怎么摆。
import { Search, Tools } from "atlas-native";
import { computed, signal, Storage } from "nsh";
import command from "../assets/command.svg";
import type { CategoryId, PaletteColor } from "./categories";
import * as layout from "./home";
import { EMPTY, type Home, layoutOf, type Style } from "./home";
import { t } from "./text";
import { FILES_PAGE } from "./search";
import { chinese } from "./settings";

export interface Command {
  /** `工具/命令`，不会变。 */
  id: string;
  title: string;
  /** 白色线条图标。 */
  icon: string;
  /** 其他能搜到它的词。 */
  keywords: string[];
  /** `view` 在面板里显示界面，`action` 只执行。 */
  mode?: "view" | "action";
  /** 只由工具自己打开，不给用户列出来。 */
  hidden?: boolean;
  hotkey?: string | null;
  /** 界面要不要搜索框，没写就是要。 */
  search?: boolean;
  /** 能接收从别的工具转交来的什么。 */
  accepts?: string[];
  /** 界面可以有自己的窗口：哪项设置决定它的样子。 */
  window?: string | null;
  /** 移动窗口的命令会落在哪。 */
  preview?: { frame: number[] } | null;
  /** 用户自己做的。 */
  custom?: boolean;
}

export interface Setting {
  id: string;
  type: "switch" | "select" | "text" | "number" | "apps";
  title: string;
  note?: string | null;
  options: { value: string; title: string }[];
  value: unknown;
}

export interface Permission {
  name: string;
  why: string;
  sensitive: boolean;
  /** 空的是还没问过。 */
  decision: "allowed" | "denied" | null;
}

/** 和 Rust 那边 `Problem::key` 对应。 */
export type ProblemKey = `manifest.${"unreadable" | "missing" | "id" | "name" | "version" | "newer" | "api" | "category" | "platform" | "command" | "path" | "home" | "widget" | "window" | "color" | "setting" | "permission" | "why" | "results" | "reserved"}` | "market.blocked" | "package.broken";

export interface Tool {
  id: string;
  name: string;
  category: CategoryId;
  enabled: boolean;
  commands: Command[];
  /** 默认放上首页的命令，没写就是第一条。 */
  home?: string[];
  /** 首页的卡片：几条命令，或者由工具给内容。 */
  widget?: "list" | string[] | null;
  /** 图标底色，没写就按类别。 */
  color?: PaletteColor | null;
  summary?: string;
  version?: string;
  source?: "official" | "listed" | "github" | "file" | "folder";
  /** 从哪个 GitHub 仓库来的。 */
  repo?: string | null;
  /** 装好以后占多大，字节。 */
  size?: number;
  /** 刚更新过，起不来要退回上一版。 */
  trial?: boolean;
  folder?: string;
  background?: boolean;
  /** 停用、删除以前要先让它还原改过的系统设置。 */
  leave?: boolean;
  /** 能同步的才有：开没开，同步哪些内容。 */
  sync?: { on: boolean; what: string } | null;
  /** 选中的文字能给出答案。 */
  results?: boolean;
  settings?: Setting[];
  permissions?: Permission[];
  /** 清单为什么读不了。`key` 是界面文字的名字。 */
  problem?: { key: ProblemKey; detail: string } | null;
}

export type KnownCommand = Command & { tool: Tool };

const HOME_KEY = "home";
const installed = signal<Tool[]>([]);
const placed = signal<Home>(EMPTY);
/** 上次的摆法读回来没有。没读回来就不存，免得用默认的盖掉。 */
let loaded = false;

export const tools = () => installed();
/** 给用户看的命令。 */
export const seen = (tool: Tool) => tool.commands.filter((c) => !c.hidden);

/** 按编号找命令。 */
export const commands = computed(
  () => new Map(installed().flatMap((tool) => tool.commands.map((c): [string, KnownCommand] => [c.id, { ...c, tool }]))),
);

/** Rust 那边的样子：命令编号不带工具名，没写的是空的。 */
export function fromNative(raw: unknown): Tool {
  const tool = raw as Tool;
  const full = (id: string) => `${tool.id}/${id}`;
  return {
    ...tool,
    name: tool.name ?? tool.id,
    category: tool.category ?? "developer",
    home: tool.home?.length ? tool.home.map(full) : undefined,
    widget: Array.isArray(tool.widget) ? tool.widget.map(full) : tool.widget,
    commands: (tool.commands ?? []).map((c) => ({ ...c, id: full(c.id), icon: c.icon ?? command.url })),
  };
}

/** 重新读装了哪些工具。装、卸、开关、授权以后都要调。 */
export function refreshTools(): void {
  setTools((Tools.list(chinese()) as unknown[]).map(fromNative));
}

export const toolOf = (id: string) => installed().find((tool) => tool.id === id);

function save(home: Home) {
  placed.set(home);
  void Storage.setItem(HOME_KEY, JSON.stringify(home));
}

export async function loadHome(): Promise<void> {
  try {
    placed.set({ ...EMPTY, ...(JSON.parse((await Storage.getItem(HOME_KEY)) ?? "{}") as Partial<Home>) });
  } catch {
    placed.set(EMPTY); // 坏了就按现在装的工具重新摆
  }
  loaded = true;
}

/** 换掉全部工具。没摆过的工具放上首页，摆过的不动。 */
export function setTools(list: Tool[]): void {
  installed.set(list);
  Search.setCommands([
    { id: FILES_PAGE, title: t("files.title"), keywords: ["最近的文件", "Recent files", "Files", "文件"] },
    ...list.filter((tool) => tool.enabled).flatMap((tool) =>
      seen(tool).map((c) => ({ id: c.id, title: c.title, keywords: [...c.keywords, tool.name] })),
    ),
  ]);
  const home = settled(placed());
  if (home === placed()) return;
  if (loaded) save(home);
  else placed.set(home);
}

/** 现在的风格里还没摆过的工具，放上它们默认的东西。 */
const settled = (home: Home) =>
  installed().filter((tool) => !tool.problem).reduce((all, tool) => { // 清单读不了的，还不知道该放什么
    const icons = tool.home ?? tool.commands.slice(0, 1).map((c) => c.id);
    const main = Array.isArray(tool.widget) ? tool.widget.slice(0, 3) : tool.commands.filter((c) => c.mode === "view").slice(0, 1).map((c) => c.id);
    return layout.settle(all, { id: tool.id, widget: !!tool.widget, icons, starters: [...new Set([...main, ...icons])] });
  }, home);

export const homeStyle = () => placed().style;
export const chooseStyle = (style: Style) => save(settled({ ...placed(), style }));
/** 把现在这种风格恢复成刚装好的样子。 */
export const resetHome = () => save(settled(layout.reset(placed())));

/** 首页现在显示的卡片。 */
export const homeCards = computed(() =>
  layoutOf(placed()).cards.flatMap(({ tool: id, wide }) => {
    const tool = toolOf(id);
    return tool?.enabled && tool.widget && !tool.problem ? [{ tool, wide }] : [];
  }),
);
/** 首页现在显示的命令。停用的工具也在，点了去工具详情。 */
export const homeIcons = computed(() => layoutOf(placed()).icons.filter((id) => commands().has(id)));

export const isOnHome = (id: string) => layoutOf(placed()).icons.includes(id);
export const toggleOnHome = (id: string) => save(layout.toggleIcon(placed(), id));
export const moveIcon = (id: string, to: number) => save(layout.moveIcon(placed(), id, to, homeIcons()));
export const hasCard = (tool: string) => layoutOf(placed()).cards.some((card) => card.tool === tool);
export const showCard = (tool: string, on: boolean) => save(layout.setCard(placed(), tool, on));
export const widenCard = (tool: string) => save(layout.widen(placed(), tool));
export const moveCard = (tool: string, to: number) => save(layout.moveCard(placed(), tool, to, homeCards().map((card) => card.tool.id)));
export const isHidden = (tool: string) => placed().hidden.includes(tool);
export const hideCard = (tool: string) => save(layout.toggleHidden(placed(), tool));
