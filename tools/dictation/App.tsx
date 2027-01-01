import { copyText, List, openWindow, say, searchText, tool } from "atlas-sdk";
import { resource } from "nsh";
import { keepBar } from "./bar";
import { Booth } from "./Booth";
import { able, changed, clear, fixes, forget, options, saidWith, send, whenOf } from "./voice";

function History() {
  const rows = resource(() => ({ n: changed(), word: searchText() }), (now) => saidWith(now.word));
  return (
    <List
      items={rows() ?? []}
      loading={rows.loading()}
      id={(r) => String(r.id)}
      title={(r) => r.text}
      detail={(r) => whenOf(r.at)}
      selectFirst={searchText() !== ""}
      placeholder={say("搜索听写记录", "Search dictation history")}
      empty={say("暂无听写记录", "No dictation history yet")}
      actions={(r) => [
        { title: say("复制", "Copy"), run: () => copyText(r.text) },
        { title: say("删除", "Delete"), shortcut: "mod+backspace", run: () => forget(r.id) },
        { title: say("全部删除", "Delete all"), run: clear },
        { title: say("设置", "Settings"), run: () => openWindow("desk") },
      ]}
    />
  );
}
tool({
  talk: { async run() { await Promise.all([options.ready, fixes.ready]); if (await able()) await send(true); } },
  desk: { window: { title: () => say("语音输入", "Dictation"), width: 980, height: 660, minWidth: 820, minHeight: 540, view: () => <Booth /> } },
  history: { view: () => <History /> },
}, async () => { keepBar(); await Promise.all([options.ready, fixes.ready]); await send(); }, undefined, () => openWindow("desk"));
