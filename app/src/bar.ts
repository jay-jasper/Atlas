// 工具在菜单栏、托盘里的图标：哪些放着，右键有哪几项。画什么由工具自己给。
// 一个工具可以有好几个：主图标的编号是空的，别的写在清单 `menuBar.more` 里，或者运行时加。每个单独放。
import { Tools } from "atlas-native";
import { effect, signal, Storage } from "nsh";
import { t } from "./text";
import { type BarEntry, hasSettings, type MoreBar, seen, type Tool, tools } from "./tools";

const KEY = "bars";
const MOST = 8;
const chosen = signal<string[]>([]);

const keyOf = (tool: string, which = "") => (which ? `${tool}#${which}` : tool);
/** 能有自己图标的工具。 */
export const canBar = (tool: Tool) => Boolean(tool.menuBar && !tool.problem);
export const inBar = (tool: string, which = "") => chosen().includes(keyOf(tool, which));
export function showInBar(tool: string, on: boolean, which = ""): void {
  const key = keyOf(tool, which);
  if (chosen().includes(key) === on) return;
  chosen.update((all) => [...all.filter((one) => one !== key), ...(on ? [key] : [])]);
  void Storage.setItem(KEY, JSON.stringify(chosen()));
}

/** 工具运行时加的图标，停了就没有了；放没放还记着，下次加回来就在。 */
const added = signal<Record<string, MoreBar[]>>({});
export const addBars = (tool: string, bars: MoreBar[]) => added.update((all) => ({ ...all, [tool]: bars }));

export interface Bar extends Partial<Omit<MoreBar, "id">> { which: string; title: string }
/** 一个工具的全部图标，主图标在最前面。编号重了的只留清单里的。 */
export function barsOf(tool: Tool): Bar[] {
  if (!canBar(tool)) return [];
  const { more = [], ...main } = tool.menuBar!;
  const all = [...more, ...(added()[tool.id] ?? [])];
  return [
    { ...main, which: "", title: tool.name, icon: main.icon ?? tool.commands[0]?.icon },
    ...all.filter((one, i) => all.findIndex((other) => other.id === one.id) === i).map(({ id, ...one }) => ({ ...one, which: id, icon: one.icon ?? main.icon ?? tool.commands[0]?.icon })),
  ];
}
export const barOf = (tool: Tool | undefined, which = "") => tool && barsOf(tool).find((one) => one.which === which);
/** 主图标以外，用户放着的那几个，告诉工具用。 */
export const moreInBar = (tool: Tool) => barsOf(tool).flatMap(({ which }) => (which && inBar(tool.id, which) ? [which] : []));
export async function loadBars(): Promise<void> {
  try {
    const all = JSON.parse((await Storage.getItem(KEY)) ?? "[]") as unknown;
    chosen.set(Array.isArray(all) ? all.filter((one): one is string => typeof one === "string") : []);
  } catch {
    chosen.set([]);
  }
}

interface Item { id: string; title: string; note?: string; symbol?: string; icon?: string; image?: string; keys?: string | null; on?: boolean; off?: boolean; items?: Item[] }
const LINE: Item = { id: "", title: "" };
/** 工具运行时给的菜单，用户停用、出错了就回到清单里写的；没事自己停下的留着。 */
const given = signal<Record<string, BarEntry[]>>({});
export const giveMenu = (tool: string, menu: BarEntry[], which = "") => given.update((all) => ({ ...all, [keyOf(tool, which)]: menu }));
/** 停用、出错了：运行时给的菜单和图标都不要了。 */
export function dropMenu(tool: string): void {
  const rest = <T,>(all: Record<string, T>) => Object.fromEntries(Object.entries(all).filter(([id]) => id.split("#")[0] !== tool));
  given.update(rest);
  added.update(rest);
}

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
    const look = { title, note, symbol, icon: one.icon ? `${tool.folder}/${one.icon}` : undefined, image: one.image ?? undefined, on, off };
    if (one.command) {
      // 这个系统上没有的命令不显示
      const command = tool.commands.find((c) => c.id === `${tool.id}/${one.command}`);
      return command ? [{ ...look, icon: look.icon ?? (look.image ? undefined : iconFor(tool, command)), id: `${RUN}${command.id}${one.text ? `\n${one.text}` : ""}`, title: title || command.title, keys: one.text ? undefined : command.hotkey }] : [];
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
export function itemsOf(tool: Tool, which = ""): Item[] {
  const written = given()[keyOf(tool.id, which)] ?? barOf(tool, which)?.menu ?? [];
  // 移动窗口的不列：一下就几十条，点菜单时最前面的窗口也不一定是想移的
  const own = written.length ? ownOf(tool, written) : seen(tool).filter((one) => !one.preview).slice(0, MOST).map((one) => ({ id: `${RUN}${one.id}`, title: one.title, icon: iconFor(tool, one), keys: one.hotkey }));
  return tidy([...own, LINE, ...(hasSettings(tool) ? [{ id: "settings", title: t("card.open"), symbol: "gearshape" }] : []), { id: "atlas", title: t("bar.manage"), symbol: "square.grid.2x2" }, { id: "hide", title: t("bar.remove"), symbol: "minus.circle" }]);
}

/** 开着的、用户要的，放到菜单栏里；停用、卸载、换了语言都跟着变。 */
export function startBars(): void {
  effect(() => {
    const all = new Map(tools().filter((tool) => tool.enabled).flatMap((tool) => barsOf(tool).map((bar) => [keyOf(tool.id, bar.which), { tool, bar }] as const)));
    Tools.bars(chosen().flatMap((key) => all.get(key) ?? []).map(({ tool, bar }) => (
      { tool: tool.id, which: bar.which, name: bar.title, folder: tool.folder ?? "", icon: bar.icon ?? null, items: itemsOf(tool, bar.which), hears: bar.hears ?? [] }
    )) as never);
  });
}
/** 有几个工具能放，设置里要不要列出来。 */
export const barTools = () => tools().filter(canBar);
