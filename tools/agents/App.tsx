import { agents, beforeLeaving, colors, List, menuBar, openCommand, say, searchText, tool, widget } from "atlas-sdk";
import { View } from "nsh";
import { keepBar } from "./bar";
import { type Look, lookOf, next, sorted } from "./flow";
import { Glance } from "./Glance";
import { ago, awake, folder, follow, jump, nameOf, problem, seen, sessions, tint, words } from "./sessions";
import { Setup } from "./Setup";

function Dot(props: { state: Look }) {
  return <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: tint(props.state) ?? "transparent", borderWidth: tint(props.state) ? 0 : 1.5, borderColor: colors().sub }} />;
}
function All() {
  return (
    <List
      items={sorted(sessions(), seen()).filter((s) => `${s.folder} ${nameOf(s.who)}`.toLowerCase().includes(searchText().trim().toLowerCase()))}
      id={(s) => s.id}
      icon={(s) => <Dot state={lookOf(s, seen())} />}
      title={(s) => folder(s) || nameOf(s.who)}
      detail={(s) => `${s.who === "claude" ? "Claude" : "Codex"}  ${words(lookOf(s, seen()))}  ${ago(s.at)}`}
      selectFirst={searchText() !== ""}
      placeholder={say("搜索会话", "Search sessions")}
      status={problem() || (awake() ? say("AI 正在运行，电脑将保持唤醒", "AI is working, so your Mac is staying awake") : "")}
      empty={searchText().trim() ? say("未找到会话", "No matching sessions") : say("没有打开的会话。如果尚未连接，请按 ⌘K，然后选择“连接 Claude Code 和 Codex”", "No sessions open. If you haven’t connected yet, press ⌘K and choose “Connect Claude Code and Codex”")}
      actions={(s) => [{ title: say("前往终端", "Go to terminal"), run: () => jump(s.id) }]}
      always={[{ title: say("连接 Claude Code 和 Codex", "Connect Claude Code and Codex"), run: () => openCommand("setup") }]}
    />
  );
}
// 停用、删除以前，把加进去的几行去掉
beforeLeaving(() => agents.disconnect());
widget.onPick(jump);
menuBar.panel(() => <Glance />, { width: 320 });
tool({ list: { view: () => <All /> }, setup: { view: () => <Setup /> }, go: { run: (input) => { const id = input.id ?? next(sessions(), seen())?.id; return id ? jump(id) : openCommand("list"); } } }, () => {
  follow();
  keepBar();
});
