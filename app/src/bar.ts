// 工具在菜单栏里的图标：哪些放着，右键有哪几项。画什么由工具自己给。
import { Tools } from "atlas-native";
import { effect, signal, Storage } from "nsh";
import { t } from "./text";
import { hasSettings, seen, type Tool, toolOf, tools } from "./tools";

const KEY = "bars";
const MOST = 8;
const chosen = signal<string[]>([]);

/** 能有自己图标的工具。 */
export const canBar = (tool: Tool) => Boolean(tool.menuBar && !tool.problem);
export const inBar = (id: string) => chosen().includes(id);
export function showInBar(id: string, on: boolean): void {
  chosen.update((all) => [...all.filter((one) => one !== id), ...(on ? [id] : [])]);
  void Storage.setItem(KEY, JSON.stringify(chosen()));
}
export async function loadBars(): Promise<void> {
  try {
    const all = JSON.parse((await Storage.getItem(KEY)) ?? "[]") as unknown;
    chosen.set(Array.isArray(all) ? all.filter((one): one is string => typeof one === "string") : []);
  } catch {
    chosen.set([]);
  }
}

const LINE = { id: "", title: "" };
/** 右键菜单里 Atlas 给的几项；工具自己的排在它们上面。 */
export function itemsOf(tool: Tool): { id: string; title: string }[] {
  // 移动窗口的不列：一下就几十条，点菜单时最前面的窗口也不一定是想移的
  const own = seen(tool).filter((one) => !one.preview).slice(0, MOST).map((one) => ({ id: `run:${one.id}`, title: one.title }));
  return [LINE, ...own, LINE, ...(hasSettings(tool) ? [{ id: "settings", title: t("card.open") }] : []), { id: "atlas", title: t("bar.manage") }, { id: "hide", title: t("bar.remove") }];
}

/** 开着的、用户要的，放到菜单栏里；停用、卸载、换了语言都跟着变。 */
export function startBars(): void {
  effect(() => {
    const shown = chosen().flatMap((id) => toolOf(id) ?? []).filter((tool) => tool.enabled && canBar(tool));
    Tools.bars(shown.map((tool) => ({ tool: tool.id, name: tool.name, folder: tool.folder ?? "", icon: tool.menuBar!.icon ?? tool.commands[0]?.icon ?? null, items: itemsOf(tool) })) as never);
  });
}
/** 有几个工具能放，设置里要不要列出来。 */
export const barTools = () => tools().filter(canBar);
