// 装了哪些工具、有哪些命令、在地图上的位置。
import { Search, Tools } from "atlas-native";
import { computed, signal, Storage } from "nsh";
import command from "../assets/command.svg";
import type { CategoryId } from "./categories";
import { chinese } from "./settings";
import { type AtlasMap, moveIsland as moved, place, remove } from "./map";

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
  hotkey?: string | null;
  /** 界面要不要搜索框，没写就是要。 */
  search?: boolean;
  /** 能接收从别的工具转交来的什么。 */
  accepts?: string[];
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
export type ProblemKey = `manifest.${"unreadable" | "missing" | "id" | "name" | "version" | "newer" | "api" | "category" | "platform" | "command" | "path" | "map" | "setting" | "permission" | "why" | "reserved"}`;

export interface Tool {
  id: string;
  name: string;
  category: CategoryId;
  enabled: boolean;
  commands: Command[];
  /** 默认放上地图的命令，没写就是第一条。 */
  map?: string[];
  summary?: string;
  version?: string;
  source?: "official" | "folder";
  folder?: string;
  background?: boolean;
  /** 能同步的才有：开没开，同步哪些内容。 */
  sync?: { on: boolean; what: string } | null;
  settings?: Setting[];
  permissions?: Permission[];
  /** 清单为什么读不了。`key` 是界面文字的名字。 */
  problem?: { key: ProblemKey; detail: string } | null;
}

export type KnownCommand = Command & { tool: Tool };

const MAP_KEY = "map";
const installed = signal<Tool[]>([]);
const placed = signal<AtlasMap>([]);

export const tools = () => installed();
export const atlasMap = () => placed();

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
    map: tool.map?.length ? tool.map.map(full) : undefined,
    commands: (tool.commands ?? []).map((c) => ({ ...c, id: full(c.id), icon: c.icon ?? command.url })),
  };
}

/** 重新读装了哪些工具。装、卸、开关、授权以后都要调。 */
export function refreshTools(): void {
  setTools((Tools.list(chinese()) as unknown[]).map(fromNative));
}

export const toolOf = (id: string) => installed().find((tool) => tool.id === id);

/** 地图上现在画得出来的部分：没装的工具不画，位置留着。 */
export const visibleMap = computed<AtlasMap>(() =>
  placed().map((island) => island && { ...island, icons: island.icons.map((id) => (id && commands().has(id) ? id : null)) }),
);

function save(map: AtlasMap) {
  placed.set(map);
  void Storage.setItem(MAP_KEY, JSON.stringify(map));
}

export async function loadMap(): Promise<void> {
  try {
    placed.set(JSON.parse((await Storage.getItem(MAP_KEY)) ?? "[]") as AtlasMap);
  } catch {
    placed.set([]); // 坏了就按现在装的工具重新摆
  }
}

/** 换掉全部工具。新工具放上地图，旧工具不动。 */
export function setTools(list: Tool[]): void {
  const before = new Set(installed().map((tool) => tool.id));
  installed.set(list);
  Search.setCommands(
    list.filter((tool) => tool.enabled).flatMap((tool) =>
      tool.commands.map((c) => ({ id: c.id, title: c.title, keywords: [...c.keywords, tool.name] })),
    ),
  );
  let map = placed();
  for (const tool of list) {
    if (before.has(tool.id)) continue;
    const wanted = tool.map ?? tool.commands.slice(0, 1).map((c) => c.id);
    for (const id of wanted) map = place(map, tool.category, id);
  }
  if (map !== placed()) save(map);
}

export function moveIsland(from: number, to: number): void {
  save(moved(placed(), from, to));
}

export const isOnMap = (id: string) => placed().some((island) => island?.icons.includes(id));

export function toggleOnMap(id: string): void {
  const command = commands().get(id);
  if (command) save(isOnMap(id) ? remove(placed(), id) : place(placed(), command.tool.category, id));
}

/** 这条命令所在类别的岛在第几格。 */
export const slotOf = (id: string) => placed().findIndex((i) => i?.category === commands().get(id)?.tool.category);
