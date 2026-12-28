import { closePanel, List, program, say, searchText, tool } from "atlas-sdk";
import { Image, resource } from "nsh";
import { clickMenu, find, type MenuItem, readMenus } from "../shared/menus";

function Menus() {
  const found = resource(() => readMenus("menusearch"));
  return (
    <List<MenuItem>
      items={find(found()?.items ?? [], searchText()).slice(0, 300)}
      loading={found.loading()}
      id={(item) => item.path}
      title={(item) => `${item.checked ? "✓ " : ""}${item.titles.at(-1)}`}
      detail={(item) => [item.titles.slice(0, -1).join(" › "), item.keys].filter(Boolean).join("    ")}
      selectFirst={searchText() !== ""}
      placeholder={found() ? say(`搜 ${found()!.app} 的菜单`, `Search ${found()!.app} menus`) : say("搜菜单", "Search menus")}
      empty={found.error() ? String((found.error() as Error).message) : found() ? say("没有这样的菜单", "No such menu item") : ""}
      actions={(item) => (item.on ? [{ title: say("点它", "Click it"), run: async () => { closePanel(); await clickMenu("menusearch", found()!.pid, item); } }] : [])}
    />
  );
}
interface Icon {
  pid: number;
  n: number;
  title: string;
  app: string;
  icon: string;
}
function Icons() {
  const found = resource(() => program.json<Icon[]>("menusearch", ["icons"], { seconds: 15 }));
  return (
    <List<Icon>
      items={(found() ?? []).filter((i) => `${i.app} ${i.title}`.toLowerCase().includes(searchText().trim().toLowerCase()))}
      loading={found.loading()}
      id={(i) => `${i.pid} ${i.n}`}
      title={(i) => i.title || i.app}
      detail={(i) => (i.title && i.title !== i.app ? i.app : "")}
      icon={(i) => <Image src={i.icon} style={{ width: 24, height: 24 }} />}
      selectFirst={searchText() !== ""}
      placeholder={say("找菜单栏图标，被挡住的也在", "Find a menu bar icon, even a hidden one")}
      empty={found.error() ? String((found.error() as Error).message) : found() ? say("没有找到", "Nothing found") : ""}
      actions={(i) => [{ title: say("打开", "Open"), run: async () => { closePanel(); await program.json("menusearch", ["open", String(i.pid), String(i.n)], { seconds: 15 }); } }]}
    />
  );
}
tool({ menus: { view: () => <Menus /> }, icons: { view: () => <Icons /> } });
