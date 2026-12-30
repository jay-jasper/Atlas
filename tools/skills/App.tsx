import { copyText, List, openCommand, openWindow, say, searchText, tool, colors } from "atlas-sdk";
import { Text, View } from "nsh";
import { Table } from "./Desk";
import { openPage, reveal } from "./Detail";
import { AGENTS, agentName, type Row } from "./model";
import { Prefs } from "./Prefs";
import { load, rows, scan, trouble } from "./store";

/** 面板里打名字找，回车在访达里显示。 */
function Find() {
  void load();
  const items = () => {
    const word = searchText().trim().toLowerCase();
    const all = rows().filter((row) => row.kind === "skill" && row.copies.length);
    if (!word) return all;
    const at = (row: Row) => { const n = row.name.toLowerCase().indexOf(word); return n === 0 ? 0 : n > 0 ? 1 : row.about.toLowerCase().includes(word) ? 2 : 3; };
    return all.map((row) => ({ row, at: at(row) })).filter((one) => one.at < 3).sort((a, b) => a.at - b.at).map((one) => one.row);
  };
  const where = (row: Row) => AGENTS.filter((agent) => scan()!.agents.includes(agent) && ["own", "shared"].includes(row.cells[agent])).map(agentName).join(say("、", ", "));
  return (
    <List
      items={items()}
      id={(row) => row.id}
      title={(row) => row.name}
      loading={!scan() && !trouble()}
      selectFirst={searchText().trim() !== ""}
      placeholder={say("找一个技能", "Find a skill")}
      empty={trouble() || (scan() ? (searchText().trim() ? say("没有找到", "Nothing found") : say("还没有技能", "No skills yet")) : say("正在读", "Reading"))}
      actions={(row) => {
        const copy = row.copies[0]!;
        return [
          { title: say("在访达里显示", "Show in Finder"), run: () => reveal(copy.spots[0]!.path) },
          { title: say("看它装在哪几家", "See which agents have it"), shortcut: "mod+o", run: () => openCommand("desk", { id: row.id }) },
          ...(copy.page ? [{ title: say("用默认的应用打开", "Open in your default app"), run: () => openPage(copy) }] : []),
          { title: say("复制位置", "Copy location"), shortcut: "mod+shift+c", run: () => copyText(copy.spots[0]!.path) },
        ];
      }}
      preview={(row) => (
        <View style={{ padding: 16, gap: 8 }}>
          <Text style={{ fontSize: 15, fontWeight: 600, color: colors().text }}>{row.name}</Text>
          <If when={where(row)}><Text style={{ fontSize: 13, lineHeight: 19, color: colors().text }}>{say(`${where(row)} 能读到`, `Available in ${where(row)}`)}</Text></If>
          <Text style={{ fontSize: 13, lineHeight: 19, numberOfLines: 12, color: colors().sub }}>{row.about || say("没有写说明", "Has no description")}</Text>
        </View>
      )}
    />
  );
}

tool({
  desk: { window: { title: () => say("编程助手的技能", "Agent skills"), width: 1060, height: 700, minWidth: 720, minHeight: 460, view: (input) => <Table at={input.id} /> } },
  mcp: { run: () => openCommand("desk", { id: "mcp" }) },
  find: { view: () => <Find /> },
  settings: { window: { title: () => say("编程助手的技能，设置", "Agent skills settings"), width: 580, height: 660, minWidth: 480, minHeight: 420, view: () => <Prefs /> } },
}, undefined, undefined, () => openWindow("settings"));
