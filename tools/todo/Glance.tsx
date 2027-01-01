// 点菜单栏图标打开的小窗：写一句就记下，下面只有今天的事，点圆圈就勾。打开时没有焦点，也没有选中的。
import { accent, Act, fade, inkOn, menuBar, openWindow, page, perform, say } from "atlas-sdk";
import { type InputRef, keymap, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { dueNow } from "./bar";
import { tally, type Todo, understand } from "./plan";
import { everything, flip, isReminder } from "./reminders";
import { add, clock, last, putOff, today, undo } from "./store";
import { lateDays, timeText, whenText } from "./words";

const MOST = 400;
export function Glance() {
  const words = signal("");
  let box: InputRef | undefined;
  const all = () => everything();
  const rows = () => {
    const morning = new Date(clock()).setHours(0, 0, 0, 0);
    return [...tally(all(), today()).left, ...all().filter((t) => t.done !== null && t.done >= morning).sort((a, b) => b.done! - a.done!)];
  };
  const due = () => dueNow(tally(all(), today()).left.filter((t) => !isReminder(t.id)), clock());
  const said = () => (words().trim() ? understand(words(), new Date(clock())) : null);
  /** 在“今天”的小窗里写的，没说哪天就是今天。 */
  const meant = () => { const one = said(); return one && { ...one, day: one.day ?? today() }; };
  const put = () => perform(async () => {
    const one = meant();
    if (!one?.title) return;
    await add(one, { minutes: one.minutes });
    words.set("");
  });
  const desk = (id?: string) => { openWindow("desk", id ? { id } : {}); menuBar.close(); };
  keymap.bind("mod+n", () => box?.focus(), { when: "always", scope: "window" });
  keymap.bind("mod+z", () => void perform(undo), { when: "notEditing", scope: "window" });
  const summary = () => { const { left, done } = tally(all(), today()); return !left.length ? (done ? say(`已全部完成，共 ${done} 件`, `All ${done} done`) : "") : done ? say(`还剩 ${left.length} 件，已完成 ${done} 件`, `${left.length} left, ${done} done`) : say(`还剩 ${left.length} 件`, `${left.length} left`); };
  return (
    <View style={{ padding: 12, gap: 8 }}>
      <Input
        ref={(node) => (box = node)}
        autoCorrect={false}
        accessibilityLabel={say("添加今天的待办", "Add a to-do for today")}
        placeholder={say("输入待办，按回车添加", "Type a to-do, then press Return")}
        value={words()}
        onChange={({ value }) => words.set(value)}
        onSubmit={() => void put()}
        style={{ height: 34, paddingHorizontal: 13, borderRadius: 17, fontSize: 14, color: page().text, placeholderColor: page().sub, backgroundColor: page().selected }}
      />
      <If when={meant()}>{(one) => <Text style={{ paddingHorizontal: 13, fontSize: 12, lineHeight: 16, numberOfLines: 1, color: accent() }}>{whenText(one())}</Text>}</If>
      <View style={{ height: 24, paddingHorizontal: 8, gap: 8, flexDirection: "row", alignItems: "center" }}>
        <Text role="header" style={{ fontSize: 15, fontWeight: 700, color: page().text }}>{say("今天", "Today")}</Text>
        <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{summary()}</Text>
        <Act bare title={say("打开时间轴", "Open timeline")} symbol="macwindow" onPress={() => desk()} />
      </View>
      <If when={rows().length} else={<Text style={{ paddingHorizontal: 8, paddingBottom: 6, fontSize: 13, lineHeight: 19, color: page().sub }}>{say("没有待办，可在上方输入", "Nothing to do. Type above to add a to-do")}</Text>}>
        <Scroll style={{ maxHeight: MOST }}>
          <Each of={rows()} key={(t) => t.id}>{(t) => <Line todo={t()} open={() => desk(t().id)} />}</Each>
        </Scroll>
      </If>
      <If when={due()}>
        {(one) => (
          <View style={{ minHeight: 40, paddingLeft: 12, paddingRight: 6, gap: 8, borderRadius: 12, flexDirection: "row", alignItems: "center", backgroundColor: page().water }}>
            <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().text }}>{say(`“${one().title}”时间到`, `“${one().title}” is due`)}</Text>
            <Act title={say("推迟 10 分钟", "Postpone 10 min")} onPress={() => perform(() => putOff(one().id))} />
          </View>
        )}
      </If>
      <If when={last()}>
        {(one) => <View style={{ paddingLeft: 8, gap: 8, flexDirection: "row", alignItems: "center" }}><Text accessibilityLiveRegion="polite" style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{one().text}</Text><Act title={say("撤销", "Undo")} onPress={() => perform(undo)} /></View>}
      </If>
    </View>
  );
}
function Line(props: { todo: Todo; open: () => void }) {
  const t = () => props.todo;
  const done = () => t().done !== null;
  const late = () => !done() && t().day! < today();
  return (
    <View style={{ minHeight: 34, flexDirection: "row", alignItems: "center", opacity: done() ? 0.55 : 1 }}>
      <View role="checkbox" accessibilityLabel={t().title} accessibilityState={{ checked: done() }} onPress={() => void perform(() => flip(t().id))} style={{ width: 34, height: 34, alignItems: "center", justifyContent: "center" }}>
        <View hoverStyle={{ backgroundColor: fade(accent(), done() ? 1 : 0.2) }} style={{ width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: accent(), alignItems: "center", justifyContent: "center", backgroundColor: done() ? accent() : "transparent" }}>
          <If when={done()}><Text style={{ fontSize: 10, lineHeight: 12, fontWeight: 700, color: inkOn(accent()) }}>✓</Text></If>
        </View>
      </View>
      <View role="button" accessibilityLabel={say(`查看“${t().title}”`, `Show “${t().title}”`)} onPress={props.open} hoverStyle={{ backgroundColor: page().selected }} style={{ flex: 1, minHeight: 32, paddingHorizontal: 8, gap: 8, borderRadius: 8, flexDirection: "row", alignItems: "center" }}>
        <Text style={{ flex: 1, fontSize: 13, lineHeight: 18, numberOfLines: 1, color: page().text, textDecorationLine: done() ? "line-through" : "none" }}>{t().title}</Text>
        <Text style={{ fontSize: 11, fontVariant: ["tabular-nums"], color: late() ? accent() : page().sub }}>{late() ? say(`已过期 ${lateDays(t().day!)} 天`, `${lateDays(t().day!)} d overdue`) : t().time === null ? "" : timeText(t().time!)}</Text>
      </View>
    </View>
  );
}
