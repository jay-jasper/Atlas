// 点菜单栏图标开的小窗：写一句就开始，下面是正在走的、专注、秒表。
import { accent, Act, fade, menuBar, openWindow, page, perform, say } from "atlas-sdk";
import { Text, View } from "nsh";
import { aim, clock, left, lengths, moreFocus, phaseName, rounds, skipFocus, today, toggleFocus } from "./focus";
import { Going, Say, Stopwatch } from "./parts";
import { long, text, timers } from "./store";

export function Glance(props: { naming: number | null; named: () => void }) {
  return (
    <View style={{ padding: 12, gap: 10 }}>
      <Say naming={props.naming} named={props.named} many={4} />
      <If when={timers().length} else={<Text style={{ paddingHorizontal: 12, fontSize: 12, lineHeight: 17, color: page().sub }}>{say("按住菜单栏图标往下拖，也可以设置计时器", "You can also hold the menu bar icon and drag down to set a timer")}</Text>}>
        <View style={{ paddingHorizontal: 12 }}><Each of={[...timers()].sort((a, b) => Number(b.rang ?? false) - Number(a.rang ?? false))} key={(t) => t.id}>{(t) => <Going timer={t()} />}</Each></View>
      </If>
      <Focus />
      <Stopwatch />
      <View style={{ paddingLeft: 12, flexDirection: "row", alignItems: "center" }}>
        <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{today() >= 60_000 ? say(`今天专注 ${long(Math.floor(today() / 60_000) * 60_000)}${rounds() ? `，完成 ${rounds()} 次` : ""}`, `Focused ${long(Math.floor(today() / 60_000) * 60_000)} today`) : say("今天还没有专注记录", "No focus time yet today")}</Text>
        <Act bare symbol="macwindow" title={say("打开主窗口", "Open main window")} onPress={() => { openWindow("desk"); menuBar.close(); }} />
      </View>
    </View>
  );
}

function Focus() {
  const c = () => clock();
  return (
    <View role="group" accessibilityLabel={say("专注", "Focus")} style={{ padding: 12, gap: 9, borderRadius: 10, backgroundColor: fade(page().text, 0.05) }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ fontSize: c() ? 20 : 14, lineHeight: c() ? 25 : 19, fontWeight: 600, fontVariant: ["tabular-nums"], color: c() && c()!.end === null ? page().sub : page().text }}>{c() ? text(left()) : say("专注", "Focus")}</Text>
          <Text style={{ fontSize: 12, numberOfLines: 1, color: page().sub }}>{c() ? `${aim(c()!)}${c()!.end === null ? say("，已暂停", ", paused") : ""}` : long(lengths().work)}</Text>
        </View>
        <If when={c()} else={<Act title={say("开始", "Start")} onPress={() => perform(() => toggleFocus())} />}>
          <Act bare symbol={c()?.end === null ? "play.fill" : "pause.fill"} title={c()?.end === null ? say("继续", "Resume") : say("暂停", "Pause")} onPress={() => perform(() => toggleFocus())} />
          <Act bare symbol="plus" title={say("延长 5 分钟", "Add 5 minutes")} onPress={() => perform(moreFocus)} />
          <Act bare symbol="forward.end.fill" title={say("跳到下一段", "Skip to next")} onPress={() => perform(skipFocus)} />
        </If>
      </View>
      <If when={c()}><Course height={3} /></If>
    </View>
  );
}

/** 这一轮走到第几个：一段专注一格，正在走的那格慢慢填满。 */
export function Course(props: { height: number }) {
  const cells = () => Array.from({ length: lengths().every }, (_, i) => i);
  const c = () => clock();
  const part = (i: number) => {
    const now = c();
    if (!now) return 0;
    if (now.phase !== "work") return i < now.round ? 1 : 0;
    return i < now.round ? 1 : i === now.round && now.total ? 1 - left() / now.total : 0;
  };
  return (
    <View accessible accessibilityLabel={c() ? say(`${phaseName(c()!.phase)}，本轮已完成 ${c()!.round} 次，共 ${lengths().every} 次`, `${phaseName(c()!.phase)}, ${c()!.round} of ${lengths().every} done in this round`) : say(`每轮 ${lengths().every} 次`, `${lengths().every} sessions in a round`)} style={{ flexDirection: "row", gap: 5 }}>
      <Each of={cells()} key={(i) => i}>
        {(i) => <View style={{ flex: 1, height: props.height, borderRadius: props.height / 2, overflow: "hidden", backgroundColor: fade(page().text, 0.12) }}><View style={{ height: props.height, borderRadius: props.height / 2, width: `${Math.round(Math.min(1, Math.max(0, part(i()))) * 100)}%`, backgroundColor: accent() }} /></View>}
      </Each>
    </View>
  );
}
