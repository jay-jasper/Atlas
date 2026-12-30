// 第一眼那句话，旁边就能动手。大窗口和小窗共用。
import { accent, Act, fade, page, perform, say, Symbol } from "atlas-sdk";
import { Text, View } from "nsh";
import type { Timed } from "./history";
import { type Endings, type Row } from "./processes";
import { latest, problem, restart, verdict } from "./sampler";
import { isSlow, slowDown, slowed, speedUp } from "./slow";
import { words } from "./verdict";

/** 说的那个能不能动：系统的、Atlas 自己的不给按钮。 */
export const target = (): Row | undefined => { const now = verdict(); return now && now.kind !== "fine" && now.row?.mine ? now.row : undefined; };
/** 停了多久，写成“2 分钟前的”。刚停的不写。 */
export const stale = (s: Timed, now = Date.now()) => { const m = Math.floor((now - s.at) / 60_000); return m < 1 ? say("刚才的", "Just now") : m < 60 ? say(`${m} 分钟前的`, `${m} min ago`) : say(`${Math.floor(m / 60)} 小时前的`, `${Math.floor(m / 60)} h ago`); };

export function Headline(props: { ending: Endings; small?: boolean }) {
  const now = latest;
  const said = () => {
    const s = now();
    if (problem()) return { title: say("取数的程序停了", "The helper stopped"), note: s ? say(`下面是${stale(s)}`, `Showing readings from ${stale(s).toLowerCase()}`) : problem(), bad: true };
    const v = verdict();
    return s && v ? words(v, s) : { title: say("正在看…", "Looking…"), note: "", bad: false };
  };
  const mark = () => (problem() ? "exclamationmark.triangle.fill" : ({ memory: "memorychip", hog: "flame.fill", busy: "flame", heat: "thermometer.high", disk: "internaldrive", fine: "checkmark" } as const)[verdict()?.kind ?? "fine"]);
  const size = () => (props.small ? 30 : 44);
  return (
    <View role="group" style={{ minHeight: props.small ? 48 : 64, gap: props.small ? 10 : 16, flexDirection: "row", alignItems: "center" }}>
      <View style={{ width: size(), height: size(), borderRadius: size() / 2, alignItems: "center", justifyContent: "center", backgroundColor: said().bad ? accent() : fade(accent(), 0.16) }}>
        <Symbol name={mark()} size={props.small ? 14 : 19} color={said().bad ? page().panel : accent()} />
      </View>
      <View style={{ flex: 1, gap: props.small ? 1 : 3 }}>
        <Text role="header" style={{ fontSize: props.small ? 14 : 23, lineHeight: props.small ? 19 : 29, fontWeight: 700, numberOfLines: props.small ? 2 : 1, color: page().text }}>{said().title}</Text>
        <Text style={{ fontSize: props.small ? 12 : 13, lineHeight: props.small ? 16 : 18, numberOfLines: props.small ? 2 : 1, fontVariant: ["tabular-nums"], color: page().sub }}>{said().note}</Text>
      </View>
      <If when={problem()}><Act strong title={say("重新开始", "Restart")} onPress={() => perform(restart)} /></If>
      <If when={!problem() && !props.ending.now() ? target() : undefined}>
        {(row) => (
          <View style={{ gap: 8, flexDirection: "row" }}>
            <If when={!props.small && verdict()?.kind !== "memory" && !isSlow(row().id)}><Act title={say("让它慢点", "Slow it down")} onPress={() => perform(() => slowDown(row()))} /></If>
            <Act strong title={say("结束", "End")} onPress={() => props.ending.ask(row())} />
          </View>
        )}
      </If>
    </View>
  );
}
/** 放慢了谁。放慢以后它不忙了，会从列表里沉下去，所以单独留一行。 */
export function Slowed() {
  return (
    <If when={slowed().length}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <Each of={slowed()} key={(one) => one.id}>
          {(one) => (
            <View style={{ height: 30, paddingLeft: 12, paddingRight: 4, gap: 8, borderRadius: 15, flexDirection: "row", alignItems: "center", backgroundColor: fade(page().text, 0.08) }}>
              <Symbol name="tortoise" size={12} />
              <Text style={{ maxWidth: 200, fontSize: 12, numberOfLines: 1, color: page().text }}>{say(`${one().name} 放慢了`, `${one().name} is slowed down`)}</Text>
              <View role="button" accessibilityLabel={say(`恢复 ${one().name}`, `Restore ${one().name}`)} onPress={() => perform(() => speedUp(one().id))} hoverStyle={{ opacity: 0.8 }} style={{ height: 22, paddingHorizontal: 9, borderRadius: 11, justifyContent: "center", backgroundColor: fade(page().text, 0.12) }}>
                <Text style={{ fontSize: 12, fontWeight: 500, color: page().text }}>{say("恢复", "Restore")}</Text>
              </View>
            </View>
          )}
        </Each>
      </View>
    </If>
  );
}
