import { type AppMenuItem, closePanel, elements, List, say, searchText, tool, type Tray } from "atlas-sdk";
import { cleanup, Image, platform, resource, signal } from "nsh";
import { find } from "../shared/menus";
import { asking, quietLine, type Shown } from "./icons";

function Menus() {
  const found = resource(() => {
    const reading = elements.menus();
    cleanup(reading.stop);
    return reading;
  });
  return (
    <List<AppMenuItem>
      items={find(found()?.items ?? [], searchText()).slice(0, 300)}
      loading={found.loading()}
      id={(item) => item.path}
      title={(item) => `${item.checked ? "✓ " : ""}${item.titles.at(-1)}`}
      detail={(item) => [item.titles.slice(0, -1).join(" › "), item.keys].filter(Boolean).join("    ")}
      selectFirst={searchText() !== ""}
      placeholder={found() ? say(`搜 ${found()!.app} 的菜单`, `Search ${found()!.app} menus`) : say("搜菜单", "Search menus")}
      empty={found.error() ? String((found.error() as Error).message) : found() ? say("没有这样的菜单", "No such menu item") : ""}
      actions={(item) => (item.on ? [{ title: say("点它", "Click it"), run: async () => { closePanel(); await elements.press(item); } }] : [])}
    />
  );
}
/** 上次看到的，下次打开先摆出来。 */
let last: Tray[] = [];
function Icons() {
  const now = signal<Shown>({ icons: last, silent: [], done: false });
  const wrong = signal("");
  const next = asking(last);
  let gone = false;
  const reading = elements.trays((icons) => { if (!gone) now.set(next({ icons })); });
  reading.then((silent) => {
    if (gone) return;
    now.set(next({ silent }));
    last = now().icons;
  }, (error: Error) => {
    if (gone) return;
    wrong.set(error.message || say("没读出来，再打开一次", "Couldn’t read the icons. Open this again"));
    now.set({ ...now(), done: true });
  });
  cleanup(() => { gone = true; if (!now().done) reading.stop(); });
  return (
    <List<Tray>
      items={wrong() ? [] : find(now().icons, searchText())}
      loading={!now().done && !now().icons.length}
      id={(i) => `${i.pid} ${i.n}`}
      title={(i) => i.titles.at(-1)!}
      detail={(i) => (i.titles.length > 1 ? i.titles[0]! : "")}
      icon={(i) => (i.icon ? <Image src={i.icon} style={{ width: 24, height: 24 }} /> : null)}
      selectFirst={searchText() !== ""}
      status={quietLine(now().silent)}
      placeholder={platform.os === "windows" ? say("找任务栏右边的图标", "Find an icon on the right of the taskbar") : say("找菜单栏图标，被挡住的也在", "Find a menu bar icon, even a hidden one")}
      empty={wrong() || (now().done ? (platform.os === "windows" ? say("没有找到。收在小箭头里的，点开它再找一次", "Nothing found. For icons behind the arrow, open it and search again") : say("没有找到", "Nothing found")) : "")}
      actions={(i) => [{ title: say("打开", "Open"), run: async () => { closePanel(); await elements.press(i); } }]}
    />
  );
}
tool({ menus: { view: () => <Menus /> }, icons: { view: () => <Icons /> } });
