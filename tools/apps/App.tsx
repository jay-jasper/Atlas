import { files, List, openCommand, openWindow, say, searchText, tool } from "atlas-sdk";
import { Image } from "nsh";
import { sizeText } from "../shared/units";
import { Table } from "./Desk";
import { ago } from "./list";
import { apps, load, pasts, trouble, undo } from "./store";

/** 打几个字找到要卸的，回车就去看要删什么。 */
function Clean() {
  void load();
  return (
    <List
      items={(apps() ?? []).filter((a) => a.find.includes(searchText().trim().toLowerCase())).sort((a, b) => a.name.localeCompare(b.name))}
      loading={!apps() && !trouble()}
      id={(a) => a.path}
      title={(a) => a.name}
      icon={(a) => <Image src={a.icon ?? ""} style={{ width: 24, height: 24 }} accessibilityLabel="" />}
      detail={(a) => [a.running ? say("开着", "open") : ago(a.used), a.size === undefined ? "" : sizeText(a.size)].filter(Boolean).join(say("，", ", "))}
      selectFirst={searchText() !== ""}
      placeholder={say("找要卸载的应用，能打拼音", "Find an app to uninstall")}
      status={say("系统自带的应用不在这里", "Apps that came with macOS aren’t listed")}
      empty={trouble() || say("没有找到", "Nothing found")}
      actions={(a) => [{ title: say("看看要卸掉什么", "See what will be removed"), run: () => openCommand("desk", { id: "clean", text: a.path }) }, { title: say("在访达里显示", "Show in Finder"), run: () => files.reveal(a.path) }]}
      always={pasts().length ? [{ title: say(`把“${pasts()[0]!.name}”放回去`, `Put “${pasts()[0]!.name}” back`), run: undo }] : []}
    />
  );
}

tool(
  {
    desk: { window: { title: () => say("应用管理", "App manager"), width: 1100, height: 720, minWidth: 900, minHeight: 500, view: (input) => <Table at={input.id} path={input.text} /> } },
    clean: { view: () => <Clean /> },
    updates: { run: () => openCommand("desk", { id: "updates" }) },
    undo: { run: undo },
  },
  undefined,
  undefined,
  () => openWindow("desk", { id: "settings" }),
);
