// 点菜单栏图标开的小窗：会话一行一个，该看的在前，点一个就回到它的终端。
import { Act, menuBar, openCommand, page, perform, say } from "atlas-sdk";
import { Scroll, Text, View } from "nsh";
import { lookOf, sorted } from "./flow";
import { ago, folder, jump, nameOf, problem, seen, sessions, tint, words } from "./sessions";

const ROW = 44;
const MOST = 8;
export function Glance() {
  const all = () => sorted(sessions(), seen());
  return (
    <View style={{ padding: 8, gap: 4 }}>
      <If when={problem()}>{(text) => <Text role="alert" style={{ padding: 10, fontSize: 12, lineHeight: 17, color: page().text }}>{text()}</Text>}</If>
      <If when={all().length} else={
        <If when={!problem()}>
          <View style={{ padding: 10, gap: 12, alignItems: "flex-start" }}>
            <Text role="status" style={{ fontSize: 13, lineHeight: 19, color: page().sub }}>{say("没有打开的 AI 会话。如果尚未连接 Claude Code 或 Codex，请先连接", "No AI sessions open. If you haven’t connected Claude Code or Codex yet, do that first")}</Text>
            <Act title={say("连接…", "Connect…")} onPress={() => { openCommand("setup"); menuBar.close(); }} />
          </View>
        </If>
      }>
        <Scroll style={{ height: Math.min(all().length, MOST) * ROW }}>
          <Each of={all()} key={(s) => s.id}>
            {(s) => {
              const look = () => lookOf(s(), seen());
              const name = () => folder(s()) || nameOf(s().who);
              return (
                <View role="button" accessibilityLabel={`${name()} ${nameOf(s().who)} ${words(look())}`} onPress={() => { menuBar.close(); void perform(() => jump(s().id)); }} hoverStyle={{ backgroundColor: page().selected }} style={{ height: ROW, paddingHorizontal: 10, gap: 10, borderRadius: 8, flexDirection: "row", alignItems: "center" }}>
                  <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: tint(look()) ?? "transparent", borderWidth: tint(look()) ? 0 : 1.5, borderColor: page().sub }} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: 600, numberOfLines: 1, color: page().text }}>{name()}</Text>
                    <Text style={{ fontSize: 12, lineHeight: 16, numberOfLines: 1, color: page().sub }}>{`${nameOf(s().who)}  ${words(look())}`}</Text>
                  </View>
                  <Text style={{ fontSize: 12, color: page().sub }}>{ago(s().at)}</Text>
                </View>
              );
            }}
          </Each>
        </Scroll>
      </If>
    </View>
  );
}
