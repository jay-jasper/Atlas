// 点菜单栏图标开的小窗：现在谁在用，下面是最近几次。
import { fade, page, say } from "atlas-sdk";
import { resource, Text, View } from "nsh";
import { calm, changed, did, doing, history, isLive, now, whenOf } from "./store";

const RECENT = 6;
export function Glance() {
  const rows = resource(() => ({ n: changed() }), () => history(RECENT + 10));
  const past = () => (rows() ?? []).filter((r) => !isLive(r)).slice(0, RECENT);
  const small = () => ({ fontSize: 12, lineHeight: 17, color: page().sub }) as const;
  return (
    <View style={{ padding: 14, gap: 10 }}>
      <If when={now().length} else={<Text role="status" style={{ fontSize: 13, lineHeight: 19, color: page().text }}>{calm()}</Text>}>
        <View style={{ gap: 8 }}>
          <Each of={now()} key={(one) => `${one.kind} ${one.id} ${one.from}`}>
            {(one) => (
              <View role="group" accessibilityLabel={say(`${one().name} 正在${doing(one().kind)}`, `${one().name} is ${doing(one().kind)}`)} style={{ gap: 9, flexDirection: "row", alignItems: "center" }}>
                <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: "#E5484D" }} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: 600, numberOfLines: 1, color: page().text }}>{one().name}</Text>
                  <Text style={{ ...small(), numberOfLines: 1 }}>{say(`正在${doing(one().kind)}，开始于 ${clock(one().from)}`, `Now ${doing(one().kind)}, since ${clock(one().from)}`)}</Text>
                </View>
              </View>
            )}
          </Each>
        </View>
      </If>
      <If when={past().length}>
        <View style={{ gap: 6 }}>
          <View style={{ height: 1, backgroundColor: fade(page().text, 0.1) }} />
          <Text role="header" style={{ marginTop: 2, fontSize: 12, fontWeight: 600, color: page().sub }}>{say("最近", "Recent")}</Text>
          <Each of={past()} key={(r) => r.key}>
            {(r) => (
              <View style={{ gap: 10, flexDirection: "row", alignItems: "center" }}>
                <Text style={{ flex: 1, fontSize: 12, lineHeight: 17, numberOfLines: 1, color: page().text }}>{`${r().name} ${did(r().kind)}`}</Text>
                <Text style={{ ...small(), fontVariant: ["tabular-nums"] }}>{whenOf(r())}</Text>
              </View>
            )}
          </Each>
        </View>
      </If>
    </View>
  );
}
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
