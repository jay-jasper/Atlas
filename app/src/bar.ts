// 工具在菜单栏里的图标：哪些放着，右键有哪几项。画什么由工具自己给。
import { Tools } from "atlas-native";
import { effect, signal, Storage } from "nsh";
import { t } from "./text";
import { type BarEntry, hasSettings, seen, type Tool, toolOf, tools } from "./tools";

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

interface Item { id: string; title: string; note?: string; symbol?: string; icon?: string; keys?: string | null; on?: boolean; off?: boolean; items?: Item[] }
const LINE: Item = { id: "", title: "" };
/** 工具运行时给的菜单，停了就回到清单里写的。 */
const given = signal<Record<string, BarEntry[]>>({});
export const giveMenu = (tool: string, menu: BarEntry[]) => given.update((all) => ({ ...all, [tool]: menu }));
export const dropMenu = (tool: string) => given.update((all) => Object.fromEntries(Object.entries(all).filter(([id]) => id !== tool)));

/** 点的是哪条命令、带什么字，写在编号里。 */
const RUN = "run:";
export const runOf = (id: string) => {
  if (!id.startsWith(RUN)) return undefined;
  const [command, ...text] = id.slice(RUN.length).split("\n");
  return { command: command!, text: text.length ? text.join("\n") : undefined };
};

/** 没单独写图标的用命令自己的，菜单里不空着。 */
const iconFor = (tool: Tool, command: { icon?: string | null }) => (command.icon ? (command.icon.startsWith("/") ? command.icon : `${tool.folder}/${command.icon}`) : undefined);

function ownOf(tool: Tool, entries: BarEntry[]): Item[] {
  return entries.flatMap((one): Item[] => {
    const { title = "", note, symbol, on, off } = one;
    const look = { title, note, symbol, icon: one.icon ? `${tool.folder}/${one.icon}` : undefined, on, off };
    if (one.command) {
      // 这个系统上没有的命令不显示
      const command = tool.commands.find((c) => c.id === `${tool.id}/${one.command}`);
      return command ? [{ ...look, icon: look.icon ?? iconFor(tool, command), id: `${RUN}${command.id}${one.text ? `\n${one.text}` : ""}`, title: title || command.title, keys: one.text ? undefined : command.hotkey }] : [];
    }
    if (one.id) return title ? [{ ...look, id: `own:${one.id}` }] : [];
    if (!one.items?.length) return [{ id: "", title }];
    const items = tidy(ownOf(tool, one.items));
    return items.length ? [{ ...look, id: "", items }] : [];
  });
}
/** 开头、结尾和连着的分隔线不要。 */
function tidy(items: Item[]): Item[] {
  const line = (one?: Item) => !one || (!one.id && !one.title && !one.items);
  return items.filter((one, at) => !line(one) || (at > 0 && items.slice(at + 1).some((next) => !line(next)) && !line(items[at - 1])));
}

/** 右键菜单：上面是工具自己排的，没排就列前几条命令；最下面几项由 Atlas 给，工具拿不掉。 */
export function itemsOf(tool: Tool): Item[] {
  const written = given()[tool.id] ?? tool.menuBar?.menu ?? [];
  // 移动窗口的不列：一下就几十条，点菜单时最前面的窗口也不一定是想移的
  const own = written.length ? ownOf(tool, written) : seen(tool).filter((one) => !one.preview).slice(0, MOST).map((one) => ({ id: `${RUN}${one.id}`, title: one.title, icon: iconFor(tool, one), keys: one.hotkey }));
  return tidy([...own, LINE, ...(hasSettings(tool) ? [{ id: "settings", title: t("card.open"), symbol: "gearshape" }] : []), { id: "atlas", title: t("bar.manage"), symbol: "square.grid.2x2" }, { id: "hide", title: t("bar.remove"), symbol: "minus.circle" }]);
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
