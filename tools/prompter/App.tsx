import { List, openSettings, openWindow, say, searchText, setChrome, toast, tool } from "atlas-sdk";
import { Prefs } from "./Dress";
import { again, all, drop, gone, lastId, nameOf, need, now, putBack, start, strip, timeText, toggleFollow } from "./prompter";
import { Stage } from "./Stage";
import { secondsOf } from "./words";

function All() {
  setChrome({
    actions: [
      { title: say("新建稿子", "New script"), shortcut: "mod+n", run: () => openWindow("desk", { id: "new" }) },
      ...(gone().length ? [{ title: say("恢复刚删除的稿子", "Restore deleted script"), shortcut: "mod+z", run: putBack }] : []),
      { title: say("设置", "Settings"), run: openSettings },
    ],
  });
  return (
    <List
      items={all().filter((s) => `${s.title} ${s.text}`.toLowerCase().includes(searchText().trim().toLowerCase())).sort((a, b) => Number(b.id === lastId()) - Number(a.id === lastId()))}
      id={(s) => s.id}
      title={nameOf}
      detail={(s) => timeText(secondsOf(s.text, now().pace))}
      text={(s) => s.text.slice(0, 80)}
      selectFirst={searchText() !== ""}
      placeholder={say("查找稿子", "Find a script")}
      empty={searchText() ? say("没有找到稿子", "No scripts match") : say("还没有稿子，按 ⌘N 新建", "No scripts yet. Press ⌘N to write one.")}
      actions={(s) => [
        { title: say("开始提词", "Start"), run: () => start(s) },
        { title: say("编辑", "Edit"), shortcut: "mod+e", run: () => openWindow("desk", { id: s.id }) },
        { title: say("删除", "Delete"), shortcut: "mod+backspace", run: async () => { await drop(s.id); toast(say("已删除，按 ⌘Z 恢复", "Deleted. Press ⌘Z to restore.")); } },
      ]}
    />
  );
}
tool({
  desk: { window: { title: () => say("提词器", "Teleprompter"), width: 1000, height: 740, minWidth: 860, minHeight: 580, view: (input) => <Stage given={input.id} /> } },
  again: { run: again },
  scripts: { view: () => <All /> },
  edit: { run: (input) => openWindow("desk", { id: input.id ?? "new" }) },
  pause: { run: need("pause") },
  follow: { run: toggleFollow },
  faster: { run: need("faster") },
  slower: { run: need("slower") },
  back: { run: need("back") },
  close: { run: () => strip.stop() },
  // 清单里没有，只从“设置”进
  prefs: { window: { title: () => say("设置", "Settings"), width: 600, height: 680, minWidth: 520, minHeight: 440, view: () => <Prefs /> } },
}, undefined, undefined, () => openWindow("prefs"));
