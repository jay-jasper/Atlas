import { type AppMenuItem, closePanel, elements, List, overlay, say, searchText, setting, type SystemShortcut, tool } from "atlas-sdk";
import { cleanup, effect, resource, untracked } from "nsh";
import { find } from "../shared/menus";
import { saved } from "../shared/saved";
import { shown } from "../shared/shown";
import { clashing } from "./clash";

type Item = AppMenuItem | SystemShortcut;
const pins = saved<Record<string, string[]>>("pins", {});
/** 按住 ⌘ 出来的那张单子由 Atlas 画。 */
const board = shown(overlay.shortcuts);
const nameOf = (item: Item) => item.titles.join(" › ");

function Hints(props: { clashes?: boolean }) {
  const found = resource(async () => {
    const reading = elements.menus({ keys: true });
    cleanup(reading.stop);
    // 系统的读不出来，应用的照样列
    const [menus, system] = await Promise.all([reading, elements.shortcuts().catch(() => [])]);
    return { ...menus, items: [...menus.items, ...system] as Item[] };
  });
  const pinned = (item: Item) => pins()[found()?.id ?? ""]?.includes(nameOf(item)) ?? false;
  const rows = () => {
    const all = found()?.items ?? [];
    if (!props.clashes) return find(all, searchText()).sort((a, b) => Number(pinned(b)) - Number(pinned(a)));
    return find(clashing(all), searchText()).sort((a, b) => a.keys.localeCompare(b.keys));
  };
  const pin = async (item: Item) => {
    const id = found()!.id;
    const now = pins()[id] ?? [];
    await pins.set({ ...pins(), [id]: pinned(item) ? now.filter((n) => n !== nameOf(item)) : [...now, nameOf(item)] });
  };
  return (
    <List<Item>
      items={rows()}
      loading={found.loading()}
      id={(item) => ("path" in item ? item.path : `system ${item.id}`)}
      title={(item) => item.titles.at(-1)!}
      detail={(item) => `${item.titles.slice(0, -1).join(" › ")}    ${item.keys}`}
      selectFirst={searchText() !== ""}
      placeholder={found() ? say(`搜索 ${found()!.app} 的快捷键`, `Search ${found()!.app} shortcuts`) : say("搜索快捷键", "Search shortcuts")}
      empty={found.error() ? String((found.error() as Error).message) : found() ? (props.clashes ? say("没有重复的快捷键", "No conflicting shortcuts") : say("未找到快捷键", "No shortcuts found")) : ""}
      actions={(item) => [
        ...(item.on ? [{ title: say("执行", "Run"), run: async () => { closePanel(); await elements.press(item); } }] : []),
        { title: pinned(item) ? say("取消置顶", "Unpin") : say("置顶", "Pin"), shortcut: "mod+d", run: () => pin(item) },
      ]}
    />
  );
}
tool({ list: { view: () => <Hints /> }, clashes: { view: () => <Hints clashes /> } }, () => {
  void pins.ready.then(() => {
    // 改了按住几秒、怎么叫出来、置顶，马上照新的来；0 秒是不出来，什么都不运行
    effect(() => {
      const now = { hold: Number(setting("hold") ?? 1), double: setting("way") === "double", pins: pins() };
      untracked(() => void (now.hold > 0 ? board.show(now) : board.stop()).catch((error: unknown) => console.warn(String(error))));
    });
  });
});
