import { closePanel, List, program, type Running, say, searchText, setting, toast, tool } from "atlas-sdk";
import { resource } from "nsh";
import { clickMenu, find, type MenuItem, readMenus } from "../shared/menus";
import { saved } from "../shared/saved";

const pins = saved<Record<string, string[]>>("pins", {});
let helper: Running | undefined;
const wanted = () => ({ hold: Number(setting("hold") ?? 1), pins: pins() });
const send = () => helper?.send(wanted());
const nameOf = (item: MenuItem) => item.titles.join(" › ");

function Hints(props: { clashes?: boolean }) {
  const found = resource(() => readMenus("keyhints", true));
  const pinned = (item: MenuItem) => pins()[found()?.id ?? ""]?.includes(nameOf(item)) ?? false;
  const rows = () => {
    const all = found()?.items ?? [];
    if (!props.clashes) return find(all, searchText()).sort((a, b) => Number(pinned(b)) - Number(pinned(a)));
    const count = new Map<string, number>();
    for (const item of all) count.set(item.keys, (count.get(item.keys) ?? 0) + 1);
    return find(all.filter((i) => count.get(i.keys)! > 1), searchText()).sort((a, b) => a.keys.localeCompare(b.keys));
  };
  const pin = async (item: MenuItem) => {
    const id = found()!.id;
    const now = pins()[id] ?? [];
    await pins.set({ ...pins(), [id]: pinned(item) ? now.filter((n) => n !== nameOf(item)) : [...now, nameOf(item)] });
    await send();
  };
  return (
    <List<MenuItem>
      items={rows()}
      loading={found.loading()}
      id={(item) => item.path}
      title={(item) => item.titles.at(-1)!}
      detail={(item) => `${item.titles.slice(0, -1).join(" › ")}    ${item.keys}`}
      selectFirst={searchText() !== ""}
      placeholder={found() ? say(`搜 ${found()!.app} 的快捷键`, `Search ${found()!.app} shortcuts`) : say("搜快捷键", "Search shortcuts")}
      empty={found.error() ? String((found.error() as Error).message) : found() ? (props.clashes ? say("没有重复的快捷键", "No conflicting shortcuts") : say("没有找到", "Nothing found")) : ""}
      actions={(item) => [
        ...(item.on ? [{ title: say("执行", "Run"), run: async () => { closePanel(); await clickMenu("keyhints", found()!.pid, item); } }] : []),
        { title: pinned(item) ? say("不再置顶", "Unpin") : say("置顶", "Pin"), shortcut: "mod+d", run: () => pin(item) },
      ]}
    />
  );
}
tool({ list: { view: () => <Hints /> }, clashes: { view: () => <Hints clashes /> } }, () => {
  void pins.ready.then(async () => {
    helper = await program.start("keyhints", ["stay"], { message() {}, end: ({ err }) => err.trim() && err.trim() !== "access" && toast(err.trim(), true), keep: true, first: wanted });
  });
});
