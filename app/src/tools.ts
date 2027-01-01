// 装了哪些工具、有哪些命令、首页怎么摆。
import { Search, Tools } from "atlas-native";
import type { Ability } from "./abilities";
import { computed, signal, Storage } from "nsh";
import command from "../assets/command.svg";
import type { CategoryId, PaletteColor } from "./categories";
import * as layout from "./home";
import { EMPTY, type Home, layoutOf, type Style } from "./home";
import { chainNames, chainOf } from "./chains";
import { isSetting, settingNames, settingTitle } from "./find";
import { LOOKS_INSIDE } from "./only";
import { t } from "./text";
import { FILES_PAGE, type Row } from "./search";
import { setBrought, type ToolLook } from "./state";
import { languages } from "./settings";
import { SUMS_PAGE } from "./sums";
import { thingOf, things } from "./things";

/** 工具给的右键菜单里的一项，原生那边已经挑好语言、截短了。 */
export interface BarEntry { command?: string; text?: string; id?: string; title?: string; note?: string; symbol?: string; icon?: string | null; image?: string | null; on?: boolean; off?: boolean; items?: BarEntry[] }
/** 主图标以外的一个。`icon` 是完整的位置。 */
export interface MoreBar { id: string; title: string; icon?: string | null; command?: string | null; note?: string; menu?: BarEntry[]; hears?: string[] }

export interface Command {
  /** `工具/命令`，不会变。 */
  id: string;
  title: string;
  /** 白色线条图标。 */
  icon: string;
  /** 其他能搜到它的词。 */
  keywords: string[];
  /** 在各种语言里叫什么，都能搜到。 */
  names?: string[];
  /** `view` 在面板里显示界面，`window` 打开工具自己的大窗口，`action` 只执行。 */
  mode?: "view" | "window" | "action";
  /** 只由工具自己打开，不给用户列出来。 */
  hidden?: boolean;
  hotkey?: string | null;
  /** 作者建议了、用户还没看过的键，没有生效。 */
  suggested?: string | null;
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
  /** 选中它时，搜索框右边能直接填的几格。 */
  arguments?: Argument[];
}
export interface Argument {
  id: string;
  title: string;
  secret: boolean;
  /** 空的是打字，写了就是几个里选一个。 */
  options: { value: string; title: string }[];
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
export type ProblemKey = `manifest.${"unreadable" | "missing" | "id" | "name" | "summary" | "version" | "newer" | "api" | "category" | "platform" | "system" | "command" | "hotkey" | "path" | "home" | "pictures" | "widget" | "window" | "color" | "look" | "setting" | "permission" | "why" | "results" | "reserved"}` | "market.blocked" | "package.broken";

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
  /** 工具自己的彩色图标，文件在哪。 */
  logo?: string | null;
  /** 截图，和除了命令还能用在哪。 */
  pictures?: string[];
  has?: ("window" | "menuBar" | "widget" | "results" | "sync")[];
  /** 能在菜单栏里有自己的图标。 */
  menuBar?: { icon?: string | null; command?: string | null; note?: string; suggested?: boolean; menu?: BarEntry[]; hears?: string[]; more?: MoreBar[] } | null;
  /** 能装在哪几个系统上。 */
  platforms?: string[];
  /** 支持哪几种语言，和现在用的是哪种。没说的是空的。 */
  languages?: string[];
  language?: string;
  /** 作者自己配的几套样子，第一套是默认的。 */
  looks?: ToolLook[];
  summary?: string;
  /** 长一点的介绍，空行分段。 */
  about?: string;
  /** 介绍没有用户的语言时，给他看的是哪种。 */
  foreign?: string | null;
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
  /** 能给 AI 和“连着做”用的。 */
  abilities?: Ability[];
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

/** 有没有东西可以在它自己的窗口里改。 */
export const hasSettings = (tool: Tool) => Boolean(!tool.problem && (tool.settings?.length || tool.looks?.length));

/** 点“打开”时执行哪条。移动窗口的不算，在 Atlas 的窗口里点只会移动这个窗口自己。 */
/** 一条命令画什么图标：工具的主命令就是它自己，有彩色图标就用那张，返回 `undefined`；别的命令各有各的。 */
export const iconOf = (command: Command & { tool: Tool }) => (command.tool.logo && mainOf(command.tool)?.id === command.id ? undefined : command.icon);
export function mainOf(tool: Tool): Command | undefined {
  if (!tool.enabled || tool.problem) return undefined;
  const all = seen(tool).filter((c) => !c.preview);
  return all.find((c) => c.mode === "window") ?? all.find((c) => c.mode === "view") ?? all[0];
}

/** 什么时候在运行：一直、到点才启动、用到才启动。 */
export function runsWhen(tool: { background?: boolean; permissions?: { name: string }[] }): "always" | "timed" | "never" {
  return tool.background ? "always" : tool.permissions?.some((one) => one.name === "schedule") ? "timed" : "never";
}
/** 不用等用户打开，Atlas 自己会启动的。定时的也要先启动一次，才知道它定了什么时候。 */
export const startsItself = (tool: Tool | undefined): tool is Tool =>
  Boolean(tool && (tool.background || tool.permissions?.some((one) => one.name === "schedule" && one.decision !== "denied")));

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
  setTools((Tools.list(languages()) as unknown[]).map(fromNative));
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

/** 用户给命令起的别名，打这几个字就能搜到它。 */
const ALIASES_KEY = "aliases";
const named = signal<Record<string, string>>({});
export const aliasOf = (command: string) => named()[command] ?? "";
export function setAlias(command: string, alias: string): void {
  named.update(({ [command]: _, ...rest }) => (alias.trim() ? { ...rest, [command]: alias } : rest));
  void Storage.setItem(ALIASES_KEY, JSON.stringify(named()));
  tellSearch();
}
export async function loadAliases(): Promise<void> {
  try {
    named.set(JSON.parse((await Storage.getItem(ALIASES_KEY)) ?? "{}") as Record<string, string>);
  } catch (error) {
    console.warn(String(error)); // 坏了就当没起过
  }
}
const PLACES = { [FILES_PAGE]: "files.title", [SUMS_PAGE]: "sums.title" } as const;
export const placeTitle = (id: string) => t(PLACES[id as keyof typeof PLACES] ?? "files.title");
/** 按编号找回一条能搜到的：命令、连着做的，或者用户配过的应用、文件、设置。 */
export function rowOf(id: string): Row | undefined {
  const command = commands().get(id);
  if (command) return { id, kind: "command", title: command.title, value: "" };
  const chain = chainOf(id);
  if (chain) return { id, kind: "chain", title: chain.name || t("chains.unnamed"), value: "" };
  const thing = thingOf(id);
  if (!thing) return undefined;
  // 设置的名字跟着界面语言走
  const title = isSetting(id) ? settingTitle(id) : thing.kind === "place" ? placeTitle(id) : thing.title;
  return { id, kind: thing.kind, title, value: thing.value };
}

/** 告诉搜索现在有哪些命令；连着做的、设置的名字换了，应用和文件配了别名，都要再说一遍。 */
export function tellSearch(): void {
  const mine = things().filter((one) => one.kind !== "setting" && one.kind !== "place");
  Search.setCommands([
    { id: FILES_PAGE, title: placeTitle(FILES_PAGE), alias: "", names: ["Files", "文件"], keywords: ["最近的文件", "Recent files", ...(LOOKS_INSIDE ? ["文件内容", "File contents"] : [])], tool: "" },
    { id: SUMS_PAGE, title: placeTitle(SUMS_PAGE), alias: "", names: ["Calculator history", "计算记录"], keywords: ["计算器", "Calculator"], tool: "" },
    ...installed().filter((tool) => tool.enabled).flatMap((tool) =>
      seen(tool).map((c) => ({ id: c.id, title: c.title, alias: "", names: c.names ?? [], keywords: c.keywords, tool: tool.name })),
    ),
    ...chainNames(),
    ...settingNames(),
    ...mine.map((one) => ({ id: one.id, title: one.title, alias: "", names: [] as string[], keywords: [] as string[], tool: "" })),
  ].map((one) => ({ ...one, alias: aliasOf(one.id) })));
}

/** 换掉全部工具。没摆过的工具放上首页，摆过的不动。 */
export function setTools(list: Tool[]): void {
  installed.set(list);
  setBrought(Object.fromEntries(list.flatMap((tool) => (tool.looks?.length ? [[tool.id, tool.looks]] : []))));
  tellSearch();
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
/** 首页现在显示的命令、应用、文件。停用的工具也在，点了去工具详情。 */
export const homeIcons = computed(() => layoutOf(placed()).icons.filter((id) => rowOf(id)));

/** 最常用的几条，菜单栏和主界面拿去显示：先是首页卡片的，再是首页图标的。 */
export const quickCommands = computed(() => {
  const cards = homeCards().flatMap(({ tool }) => (Array.isArray(tool.widget) ? tool.widget.slice(0, 1) : tool.commands.filter((c) => c.mode === "view").slice(0, 1).map((c) => c.id)));
  return [...new Set([...cards, ...homeIcons()])].map((id) => commands().get(id)).filter((c): c is KnownCommand => !!c && c.tool.enabled && !c.tool.problem);
});

export const isOnHome = (id: string) => layoutOf(placed()).icons.includes(id);
export const toggleOnHome = (id: string) => save(layout.toggleIcon(placed(), id));
export const moveIcon = (id: string, to: number) => save(layout.moveIcon(placed(), id, to, homeIcons()));
export const hasCard = (tool: string) => layoutOf(placed()).cards.some((card) => card.tool === tool);
export const showCard = (tool: string, on: boolean) => save(layout.setCard(placed(), tool, on));
export const widenCard = (tool: string) => save(layout.widen(placed(), tool));
export const moveCard = (tool: string, to: number) => save(layout.moveCard(placed(), tool, to, homeCards().map((card) => card.tool.id)));
export const isHidden = (tool: string) => placed().hidden.includes(tool);
export const hideCard = (tool: string) => save(layout.toggleHidden(placed(), tool));
