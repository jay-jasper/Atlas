import { files, List, openCommand, openWindow, say, searchText, tool } from "atlas-sdk";
import { Image } from "nsh";
import { sizeText } from "../shared/units";
import { Table } from "./Desk";
import { ago } from "./list";
import { apps, load, pasts, trouble, undo } from "./store";
import { isFile, windows } from "./words";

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
      detail={(a) => [a.running ? say("已打开", "open") : ago(a.used), a.size === undefined ? "" : sizeText(a.size)].filter(Boolean).join(say("，", ", "))}
      selectFirst={searchText() !== ""}
      placeholder={say("搜索要卸载的应用，支持拼音", "Search for an app to uninstall")}
      status={say("不显示系统自带的应用", "Apps that came with macOS aren’t listed")}
      empty={trouble() || say("未找到应用", "No apps found")}
      actions={(a) => [{ title: say("查看将移除的内容", "See what will be removed"), run: () => openCommand("desk", { id: "clean", text: a.path }) }, ...(isFile(a.path) ? [{ title: say("在访达中显示", "Show in Finder"), run: () => files.reveal(a.path) }] : [])]}
      always={pasts().length ? [{ title: windows ? say(`放回“${pasts()[0]!.name}”的文件和设置`, `Put back files and settings from “${pasts()[0]!.name}”`) : say(`将“${pasts()[0]!.name}”放回原处`, `Put “${pasts()[0]!.name}” back`), run: undo }] : []}
    />
  );
}

tool(
  {
    desk: { window: { title: () => say("应用管理", "App manager"), width: 1100, height: 720, minWidth: 900, minHeight: 500, view: (input) => <Table at={input.id} path={input.text} /> } },
    clean: { view: () => <Clean /> },
    updates: { run: () => openCommand("desk", { id: "updates" }) },
    undo: { run: undo },
    // Windows 上放不回应用，名字要另写，所以是另一条命令
    restore: { run: undo },
  },
  undefined,
  undefined,
  () => openWindow("desk", { id: "settings" }),
);
