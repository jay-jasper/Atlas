import { List, openWindow, say, searchText, tool } from "atlas-sdk";
import { computed, Image } from "nsh";
import { Board } from "./Board";
import { deeds } from "./deeds";
import { find, load, openPage, pages } from "./pages";
import { Apps, Disks } from "./Pick";
import { flip } from "./switches";

function Pages() {
  void load();
  const shown = computed(() => find(pages() ?? [], searchText()));
  return (
    <List
      items={shown()}
      loading={pages() === null}
      id={(row) => row.key}
      title={(row) => row.title}
      detail={(row) => (row.anchor ? row.page.name : "")}
      icon={(row) => <Image src={row.page.icon} style={{ width: 24, height: 24 }} />}
      selectFirst={searchText().trim() !== ""}
      placeholder={say("查找设置，例如录屏、键盘、登录项", "Find a setting, such as screen recording or keyboard")}
      empty={pages() === null ? "" : say("系统设置里没有找到这一项", "Nothing in System Settings matches")}
      actions={(row) => [{ title: say("打开", "Open"), run: () => openPage(row) }]}
    />
  );
}

tool(
  {
    toggles: { window: { title: () => say("快捷开关", "Quick toggles"), width: 1000, height: 660, minWidth: 900, minHeight: 500, view: (input) => <Board settings={input.id === "settings"} /> } },
    pages: { view: () => <Pages /> },
    quit: { view: () => <Apps /> },
    disks: { view: () => <Disks /> },
    dark: { run: () => flip("dark") },
    mic: { run: () => flip("mic") },
    desktop: { run: () => flip("desktop") },
    ...Object.fromEntries(Object.entries(deeds).map(([id, run]) => [id, { run }])),
  },
  undefined,
  undefined,
  () => openWindow("toggles", { id: "settings" }),
);
