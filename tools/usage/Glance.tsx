// 点菜单栏图标开的小窗：几段额度各剩多少、几时重置，和今天用了多少。
import { Act, fade, menuBar, openCommand, page, perform, say } from "atlas-sdk";
import { Text, View } from "nsh";
import { canRead, linked } from "./Connect";
import { at, dayOf, limits, load, money, problem, sum, tokens, total, usage } from "./data";
import { LimitBar } from "./LimitBar";

export function Glance() {
  void load();
  const small = () => ({ fontSize: 12, lineHeight: 17, color: page().sub }) as const;
  const today = () => (usage()?.rows ?? []).filter((r) => r.day === dayOf(0));
  const go = (command: string) => { openCommand(command); menuBar.close(); };
  const reading = () => (at() === null ? say("正在读取使用记录", "Reading the usage logs") : say(`正在读取使用记录，${Math.round(at()! * 100)}%`, `Reading the usage logs, ${Math.round(at()! * 100)}%`));
  return (
    <View style={{ padding: 14, gap: 14 }}>
      <If when={problem()}>{(text) => <Text role="alert" style={{ fontSize: 12, lineHeight: 17, color: page().text }}>{text()}</Text>}</If>
      <If when={usage()} else={<If when={!problem()}><Text role="status" style={small()}>{reading()}</Text></If>}>
        <Each of={limits()} key={(l) => `${l.who} ${l.minutes}`}>{(l) => <LimitBar limit={l()} ink={page()} />}</Each>
        <If when={!limits().length}><Text style={small()}>{say("暂无额度信息", "No limits to show yet")}</Text></If>
        <If when={canRead && !linked() && !usage()?.claude.length}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <Text style={{ ...small(), flex: 1 }}>{say("连接后可显示 Claude 额度", "Connect to show Claude’s limits")}</Text>
            <Act title={say("连接…", "Connect…")} onPress={() => go("claude")} />
          </View>
        </If>
        <View style={{ height: 1, backgroundColor: fade(page().text, 0.1) }} />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={{ flex: 1, fontSize: 12, lineHeight: 17, numberOfLines: 1, color: page().text }}>{say(`今天折合 ${money(today())}，${tokens(sum(today(), total))} 个 token`, `Today ${money(today())}, ${tokens(sum(today(), total))} tokens`)}</Text>
          <Act title={say("刷新", "Refresh")} onPress={() => perform(() => load(true))} />
        </View>
      </If>
    </View>
  );
}
