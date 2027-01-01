// 右边一栏：今天的钟点、日历里已有的日程，和待办放在一起看还塞得下多少。把一件事拖上来就定了几点、做多久，只改待办，不写日历。
import { accent, Act, fade, inkOn, look, page, perform, say } from "atlas-sdk";
import { computed, effect, cleanup, Scroll, type ScrollRef, signal, Text, untracked, View } from "nsh";
import { blocks } from "../calendar/grid";
import { allowEvents, type Planned, planned, seen, showBeside, wrong } from "./events";
import { momentOf, type Todo } from "./plan";
import { isReminder } from "./reminders";
import { Lifted } from "./Rows";
import { clock, move, today, todos } from "./store";
import { timeText } from "./words";
import { dateOf } from "../shared/when";

export const BESIDE = 250;
const [HOUR, GUTTER] = [48, 44];
/** 没说多久的，先当半小时。 */
const USUAL = 30;
type Mark = Planned & { todo?: Todo };

export function Day(props: { pick: (id: string) => void }) {
  /** 正拖到第几分钟。 */
  const over = signal<number | null>(null);
  let scroll: ScrollRef | undefined;
  const minute = () => new Date(clock()).getHours() * 60 + new Date(clock()).getMinutes();
  const midnight = computed(() => dateOf(today()).getTime());
  const whole = () => planned().filter((e) => e.allDay);
  const marks = computed((): Mark[] => [
    ...planned().filter((e) => !e.allDay),
    ...todos().filter((t) => t.day === today() && t.time !== null && t.done === null && !isReminder(t.id)).map((t) => ({ id: t.id, title: t.title, start: momentOf(t.day!, t.time!), end: momentOf(t.day!, t.time! + (t.minutes ?? USUAL)), allDay: false, color: accent(), todo: t })),
  ]);
  effect(() => {
    const top = untracked(() => Math.max(0, minute() / 60 - 1.5) * HOUR);
    const timer = setTimeout(() => scroll?.scrollTo({ y: top, animated: false }), 0);
    cleanup(() => clearTimeout(timer));
  });
  const snap = (y: number) => Math.min(1425, Math.max(0, Math.round((y / HOUR) * 4) * 15));
  const long = (id: string) => todos().find((t) => t.id === id)?.minutes ?? USUAL;
  return (
    <View style={{ width: BESIDE, flex: 1, backgroundColor: page().water }}>
      <View style={{ height: 40, paddingLeft: 14, paddingRight: 8, flexDirection: "row", alignItems: "center" }}>
        <Text role="header" style={{ flex: 1, fontSize: 13, fontWeight: 600, color: page().text }}>{say("今天的日程", "Today’s schedule")}</Text>
        <Act bare title={say("隐藏日程", "Hide the schedule")} symbol="xmark" onPress={() => perform(() => showBeside(false))} />
      </View>
      <If when={wrong() || seen() === false}>
        <View style={{ marginHorizontal: 12, marginBottom: 10, padding: 12, gap: 10, borderRadius: 10, alignItems: "flex-start", backgroundColor: page().selected }}>
          <Text style={{ fontSize: 12, lineHeight: 18, color: page().text }}>{wrong() || say("允许 Atlas 读取日历后，今天的日程会显示在这里。仅读取，不会修改", "Let Atlas read your calendars to see today’s events here. It never changes them")}</Text>
          <Act strong title={wrong() ? say("重试", "Try again") : say("允许", "Allow")} onPress={() => perform(allowEvents)} />
        </View>
      </If>
      <If when={whole().length}>
        <View style={{ paddingLeft: GUTTER, paddingRight: 8, paddingBottom: 6, gap: 3 }}>
          <Each of={whole().slice(0, 3)} key={(e) => e.id}>{(e) => <View style={{ height: 20, paddingHorizontal: 7, borderRadius: 5, justifyContent: "center", backgroundColor: fade(tint(e().color), look().dark ? 0.42 : 0.24) }}><Text style={{ fontSize: 11, numberOfLines: 1, color: page().text }}>{e().title}</Text></View>}</Each>
          <If when={whole().length > 3}><Text style={{ fontSize: 11, color: page().sub }}>{say(`还有 ${whole().length - 3} 项全天日程`, `${whole().length - 3} more all day`)}</Text></If>
        </View>
      </If>
      <Scroll ref={scroll} style={{ flex: 1 }}>
        <View
          testID="day"
          onDragOver={({ y }) => over.set(snap(y))}
          onDragLeave={() => over.set(null)}
          onDrop={({ value, y }) => { const id = (value as { todo: string }).todo; over.set(null); void perform(() => move([id], { day: today(), time: snap(y), minutes: long(id) })); }}
          style={{ height: 24 * HOUR + 10 }}
        >
          <Each of={Array.from({ length: 23 }, (_, i) => i + 1)}>
            {(hour) => (
              <>
                <If when={Math.abs(hour() * 60 - minute()) > 14}><Text style={{ position: "absolute", left: 0, width: GUTTER - 8, top: hour() * HOUR - 7, textAlign: "right", fontSize: 10, lineHeight: 14, fontVariant: ["tabular-nums"], color: page().sub }}>{timeText(hour() * 60)}</Text></If>
                <View style={{ position: "absolute", left: GUTTER, right: 0, top: hour() * HOUR, height: 1, backgroundColor: page().shore }} />
              </>
            )}
          </Each>
          <View style={{ position: "absolute", left: GUTTER, right: 8, top: 0, bottom: 0 }}>
            <Each of={blocks(marks(), midnight())} key={(b) => `${b.item.todo ? "todo" : "event"} ${b.item.id} ${b.item.start}`}>
              {(b) => <Block mark={b().item} top={(b().top / 60) * HOUR} height={((b().bottom - b().top) / 60) * HOUR} left={(b().lane / b().lanes) * 100} width={100 / b().lanes} over={b().item.end < clock()} pick={props.pick} />}
            </Each>
          </View>
          <Text style={{ position: "absolute", left: 0, width: GUTTER - 8, top: (minute() / 60) * HOUR - 7, textAlign: "right", fontSize: 10, lineHeight: 14, fontWeight: 700, fontVariant: ["tabular-nums"], color: accent() }}>{timeText(minute())}</Text>
          <View style={{ position: "absolute", left: GUTTER, right: 0, top: (minute() / 60) * HOUR, height: 2, backgroundColor: accent(), pointerEvents: "none" }} />
          <If when={over() !== null}>
            <View style={{ position: "absolute", left: GUTTER, right: 8, top: (over()! / 60) * HOUR, height: HOUR / 2, borderRadius: 6, borderWidth: 2, borderStyle: "dashed", borderColor: accent(), paddingHorizontal: 6, backgroundColor: fade(accent(), 0.14), pointerEvents: "none" }}><Text style={{ fontSize: 11, lineHeight: 18, fontWeight: 600, fontVariant: ["tabular-nums"], color: page().text }}>{timeText(over()!)}</Text></View>
          </If>
        </View>
      </Scroll>
      <Text style={{ padding: 12, fontSize: 11, lineHeight: 16, color: page().sub }}>{say("将左侧的待办拖到这里，即可设置时间", "Drag a to-do here to give it a time")}</Text>
    </View>
  );
}
const tint = (color: string) => (/^#[0-9a-f]{6}$/i.test(color) ? color : "#888888");
function Block(props: { mark: Mark; top: number; height: number; left: number; width: number; over: boolean; pick: (id: string) => void }) {
  const { todo } = props.mark;
  return (
    <View style={{ position: "absolute", top: props.top, height: props.height, left: `${props.left}%`, width: `${props.width}%`, paddingLeft: 2, paddingBottom: 2, opacity: props.over ? 0.6 : 1 }}>
      <If when={todo} else={
        <View accessible accessibilityLabel={`${timeText(minutesAt(props.mark.start))} ${props.mark.title}`} style={{ flex: 1, paddingHorizontal: 7, paddingTop: 3, borderRadius: 6, overflow: "hidden", backgroundColor: fade(tint(props.mark.color), look().dark ? 0.34 : 0.2) }}><Text style={{ fontSize: 11, lineHeight: 15, numberOfLines: props.height > 40 ? 2 : 1, color: page().text }}>{props.mark.title}</Text></View>
      }>
        <View role="button" accessibilityLabel={say(`日程“${props.mark.title}”`, `“${props.mark.title}” in the schedule`)} onPress={() => props.pick(props.mark.id)} dragValue={{ todo: props.mark.id }} dragPreview={<Lifted title={props.mark.title} />} hoverStyle={{ opacity: 0.85 }} style={{ flex: 1, paddingHorizontal: 7, paddingTop: 3, borderRadius: 6, overflow: "hidden", backgroundColor: accent() }}><Text style={{ fontSize: 11, lineHeight: 15, fontWeight: 600, numberOfLines: props.height > 40 ? 2 : 1, color: inkOn(accent()) }}>{props.mark.title}</Text></View>
      </If>
    </View>
  );
}
const minutesAt = (at: number) => { const d = new Date(at); return d.getHours() * 60 + d.getMinutes(); };
