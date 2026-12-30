// 点菜单栏图标打开的小窗：先是接下来的和入会，再是这一周、那天的日程、写一句就加。月历点一下才展开，记住。打开时什么都没选中，输入框也没有焦点。
import { accent, Act, fade, inkOn, menuBar, openWindow, page, perform, say, Symbol } from "atlas-sdk";
import { cleanup, computed, effect, type InputRef, keymap, linkedSignal, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { longDay, text, tint, whenText } from "./bits";
import { saved } from "../shared/saved";
import { keyOf, upcoming } from "./flow";
import { plusDays, weekOf, weeksOf } from "./grid";
import { add, agenda, allowed, china, clock, covers, dayInfo, dayName, type Event, first, last, lookAt, needMonth, noAccess, now, open, soon, span, startOf, target, tickOff, undo, unwant, want } from "./live";
import { settle } from "./said";

const MOST = 6;
/** 摆整个月，还是只摆一周。 */
const whole = saved<boolean>("whole month", false);
export function Glance() {
  const today = computed(() => startOf(now()));
  /** 用户点过的那天；没点过就是今天，也不画成选中。 */
  const picked = signal<number | null>(null);
  const at = () => picked() ?? today();
  const month = linkedSignal(() => new Date(at()).setDate(1));
  const weeks = computed(() => (whole() ? weeksOf(month(), first()) : [weekOf(at(), first())]));
  effect(() => {
    const [from, to] = [Math.min(weeks()[0]![0]!, at()), Math.max(weeks().at(-1)!.at(-1)!, at())];
    china();
    want("bar", from, plusDays(to, 2)); // 今天没有了要接着列明天的
    for (const day of new Set([from, at(), month(), to])) needMonth(day);
  });
  cleanup(() => unwant("bar"));
  const turn = (n: number) => { if (!whole()) return picked.set(plusDays(at(), n * 7)); const d = new Date(month()); month.set(new Date(d.getFullYear(), d.getMonth() + n, 1).getTime()); };
  const desk = (day: number) => { openWindow("desk", { id: `day ${day}` }); menuBar.close(); };

  const words = signal("");
  let box: InputRef | undefined;
  const said = () => settle(words(), { start: at(), end: at(), allDay: true, repeat: "" }, now());
  const put = () => perform(async () => {
    if (!words().trim()) return;
    const { found: _, ...one } = said();
    await add({ ...one, title: one.title || say("新日程", "New event") });
    words.set("");
    picked.set(startOf(one.start));
  });
  const here = { when: "notEditing", scope: "window", repeat: true } as const;
  for (const [key, days] of [["left", -1], ["right", 1], ["up", -7], ["down", 7]] as const) keymap.bind(key, () => picked.set(plusDays(at(), days)), here);
  keymap.bind("mod+n", () => box?.focus(), { when: "always", scope: "window" });
  keymap.bind("mod+z", () => void perform(undo), { when: "notEditing", scope: "window" });

  return (
    <If when={allowed() !== false} else={
      <View style={{ padding: 18, gap: 14 }}>
        <Text style={{ fontSize: 13, lineHeight: 20, color: page().text }}>{noAccess().text}</Text>
        <View style={{ flexDirection: "row" }}><Act strong title={noAccess().button} onPress={() => perform(noAccess().run)} /></View>
      </View>
    }>
      <View style={{ padding: 12, gap: 10 }}>
        <Each of={upcoming(soon(), now())} key={keyOf}>{(e) => <Next event={e()} />}</Each>
        <If when={!upcoming(soon(), now()).length}><Text style={{ paddingHorizontal: 8, paddingTop: 2, fontSize: 13, lineHeight: 18, color: page().sub }}>{say("接下来一周没有日程", "Nothing in the next week")}</Text></If>
        <View>
          <View style={{ height: 28, paddingLeft: 8, flexDirection: "row", alignItems: "center" }}>
            <Text style={{ flex: 1, fontSize: 14, fontWeight: 600, color: page().text }}>{text(whole() ? month() : at(), { year: "numeric", month: "long" })}</Text>
            <If when={picked() !== null && picked() !== today()}><Act title={say("今天", "Today")} onPress={() => { picked.set(null); month.set(new Date(today()).setDate(1)); }} /></If>
            <Act bare title={whole() ? say("上个月", "Previous month") : say("上一周", "Previous week")} symbol="chevron.left" onPress={() => turn(-1)} />
            <Act bare title={whole() ? say("下个月", "Next month") : say("下一周", "Next week")} symbol="chevron.right" onPress={() => turn(1)} />
            <Act bare title={whole() ? say("只看这一周", "Show one week") : say("看整个月", "Show the whole month")} symbol={whole() ? "chevron.up" : "chevron.down"} onPress={() => perform(() => whole.set(!whole()))} />
          </View>
          <View style={{ paddingTop: 4, flexDirection: "row" }}><Each of={weeks()[0]!} key="index">{(day) => <Text style={{ flex: 1, textAlign: "center", fontSize: 10, lineHeight: 16, color: page().sub }}>{text(day(), { weekday: "narrow" })}</Text>}</Each></View>
          <Each of={weeks()} key={(week) => week[0]!}>
            {(week) => <View style={{ flexDirection: "row" }}><Each of={week()} key="index">{(day) => <Cell day={day()} today={day() === today()} on={day() === picked()} out={whole() && new Date(day()).getMonth() !== new Date(month()).getMonth()} press={(twice) => (twice ? desk(day()) : picked.set(day()))} />}</Each></View>}
          </Each>
        </View>
        <View style={{ height: 1, backgroundColor: page().shore }} />
        <Agenda at={at()} today={today()} more={desk} />
        <If when={last()}>
          {(one) => <View style={{ paddingLeft: 8, gap: 8, flexDirection: "row", alignItems: "center" }}><Text accessibilityLiveRegion="polite" style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{one().text}</Text><Act title={say("撤销", "Undo")} onPress={() => perform(undo)} /></View>}
        </If>
        <View style={{ gap: 5 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Input
              ref={(node) => (box = node)}
              autoCorrect={false}
              disabled={!target()}
              accessibilityLabel={say("写一句，加进日历", "Add an event by typing")}
              placeholder={target() ? say("写一句，例如 明天下午三点 评审", "Such as review tomorrow 3pm") : say("没有能写的日历", "No calendar can be written to")}
              value={words()}
              onChange={({ value }) => words.set(value)}
              onSubmit={() => void put()}
              style={{ flex: 1, height: 30, paddingHorizontal: 11, borderRadius: 15, fontSize: 13, color: page().text, placeholderColor: page().sub, backgroundColor: page().selected }}
            />
            <Act bare title={say("打开大窗口", "Open the calendar window")} symbol="macwindow" onPress={() => desk(at())} />
          </View>
          <If when={words().trim()}><Text style={{ paddingHorizontal: 11, fontSize: 12, lineHeight: 17, color: said().found ? accent() : page().sub }}>{said().found ? say(`${whenText(said())}。按回车加进去`, `${whenText(said())}. Press Return to add`) : say(`没认出时间，放在${longDay(at())}，全天`, `No time recognized. All day on ${longDay(at())}`)}</Text></If>
        </View>
      </View>
    </If>
  );
}

/** 快要开的、正在开的。 */
function Next(props: { event: Event }) {
  const e = () => props.event;
  const wait = () => Math.ceil((e().start - now()) / 60_000);
  const rest = () => Math.max(1, Math.ceil((e().end - now()) / 60_000));
  return (
    <View style={{ padding: 10, gap: 10, borderRadius: 11, flexDirection: "row", alignItems: "center", backgroundColor: page().water }}>
      <View style={{ width: 4, alignSelf: "stretch", borderRadius: 2, backgroundColor: tint(e()) }} />
      <View role="button" accessibilityLabel={say(`看“${e().title}”`, `Show “${e().title}”`)} onPress={() => { lookAt(e()); menuBar.close(); }} hoverStyle={{ opacity: 0.7 }} style={{ flex: 1, gap: 2 }}>
        <Text style={{ fontSize: 14, lineHeight: 19, fontWeight: 600, numberOfLines: 2, color: page().text }}>{e().title || say("没有名字", "Untitled")}</Text>
        <Text style={{ fontSize: 12, lineHeight: 16, fontVariant: ["tabular-nums"], color: page().sub }}>{`${startOf(e().start) === startOf(now()) ? "" : `${dayName(e().start)} `}${span(e())}${say("，", ", ")}${wait() >= 1440 ? say(`${Math.floor(wait() / 1440)} 天后`, `in ${Math.floor(wait() / 1440)} d`) : wait() >= 60 ? say(`${Math.floor(wait() / 60)} 小时后`, `in ${Math.floor(wait() / 60)} h`) : wait() > 0 ? say(`${wait()} 分钟后`, `in ${wait()} min`) : say(`还剩 ${rest()} 分钟`, `${rest()} min left`)}`}</Text>
      </View>
      <If when={e().link}>{(link) => <Act strong title={say("入会", "Join")} onPress={() => { menuBar.close(); return perform(() => open(link())); }} />}</If>
    </View>
  );
}

function Cell(props: { day: number; today: boolean; on: boolean; out: boolean; press: (twice: boolean) => void }) {
  const info = () => dayInfo(props.day);
  const dots = () => [...new Set(agenda().filter((e) => covers(e, props.day)).map(tint))].slice(0, 3);
  const ink = (color: string) => (props.out ? fade(color, 0.4) : color);
  return (
    <View role="button" accessibilityLabel={[longDay(props.day), info()?.full, info()?.term, info()?.off === undefined ? "" : info()!.off ? say("放假", "Day off") : say("调休上班", "Work day"), dots().length ? say("有日程", "has events") : ""].filter(Boolean).join(" ")} accessibilityState={{ selected: props.on }}
      onPress={(press) => props.press(press.clickCount === 2)} hoverStyle={{ backgroundColor: fade(page().selected, 0.6) }} style={{ flex: 1, height: china() ? 42 : 33, paddingTop: 2, borderRadius: 8, alignItems: "center", backgroundColor: props.on ? page().selected : "transparent" }}>
      <View style={{ width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center", backgroundColor: props.today ? accent() : "transparent" }}>
        <Text style={{ fontSize: 13, fontVariant: ["tabular-nums"], fontWeight: props.today ? 700 : 400, color: props.today ? inkOn(accent()) : ink(page().text) }}>{String(new Date(props.day).getDate())}</Text>
      </View>
      <If when={china()}><Text style={{ fontSize: 9, lineHeight: 11, numberOfLines: 1, color: ink(info()?.term || info()?.off !== undefined ? accent() : page().sub) }}>{`${info()?.off === undefined ? "" : info()!.off ? "休" : "班"}${info()?.off !== undefined ? "" : info()?.term ?? info()?.moon ?? ""}`}</Text></If>
      <View style={{ height: 4, marginTop: 1, gap: 2, flexDirection: "row" }}><Each of={dots()}>{(color) => <View style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: ink(color()) }} />}</Each></View>
    </View>
  );
}

/** 那天的日程。今天的过完了，接着列明天的。 */
function Agenda(props: { at: number; today: number; more: (day: number) => void }) {
  const on = (day: number) => agenda().filter((e) => covers(e, day)).sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start - b.start);
  const over = (e: Event) => (e.done === undefined ? !e.allDay && e.end <= now() : e.done);
  const mine = () => on(props.at);
  const done = () => props.at === props.today && mine().every(over);
  return (
    <View style={{ gap: 6 }}>
      <Block day={props.at} title={dayName(props.at)} all={mine()} over={over} more={props.more} empty={done() && mine().length ? say("今天没有了", "Nothing left today") : say("没有日程", "Nothing planned")} done={done()} />
      <If when={done() && on(plusDays(props.at, 1)).length}><Block day={plusDays(props.at, 1)} title={dayName(plusDays(props.at, 1))} all={on(plusDays(props.at, 1))} over={over} more={props.more} empty="" done={false} /></If>
    </View>
  );
}
function Block(props: { day: number; title: string; all: Event[]; over: (e: Event) => boolean; empty: string; done: boolean; more: (day: number) => void }) {
  // 放不下时先收过去了的，还没开始的要看得见
  const from = () => { const next = props.all.findIndex((e) => !props.over(e)); return Math.max(0, Math.min(next < 0 ? props.all.length : next, props.all.length - MOST)); };
  const shown = () => props.all.slice(from(), from() + MOST);
  const rest = () => props.all.length - shown().length;
  return (
    <View>
      <View style={{ height: 24, paddingHorizontal: 8, gap: 8, flexDirection: "row", alignItems: "center" }}>
        <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{props.title}</Text>
        <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{!props.all.length || props.done ? props.empty : ""}</Text>
      </View>
      <Each of={shown()} key={keyOf}>
        {(e) => (
          <View role="button" accessibilityLabel={`${span(e())} ${e().title}`} onPress={() => { lookAt(e()); menuBar.close(); }} hoverStyle={{ backgroundColor: page().selected }} style={{ height: 26, paddingHorizontal: 8, gap: 8, borderRadius: 7, flexDirection: "row", alignItems: "center", opacity: props.over(e()) ? 0.5 : 1 }}>
            <Text style={{ width: 38, fontSize: 12, fontVariant: ["tabular-nums"], color: page().sub }}>{e().allDay ? say("全天", "All day") : e().start < props.day ? "00:00" : clock(e().start)}</Text>
            <If when={e().done === undefined} else={
              <View role="checkbox" accessibilityLabel={say(`提醒事项“${e().title}”`, `Reminder “${e().title}”`)} accessibilityState={{ checked: e().done === true }} onPress={() => void perform(() => tickOff(e()))} style={{ width: 20, height: 26, marginHorizontal: -6, alignItems: "center", justifyContent: "center" }}><View style={{ width: 13, height: 13, borderRadius: 7, borderWidth: 1.5, borderColor: tint(e()), backgroundColor: e().done ? tint(e()) : "transparent" }} /></View>
            }><View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: tint(e()) }} /></If>
            <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: page().text, textDecorationLine: e().done ? "line-through" : "none" }}>{e().title || say("没有名字", "Untitled")}</Text>
            <If when={e().link && !props.over(e())}>
              <View role="button" accessibilityLabel={say(`加入“${e().title}”`, `Join “${e().title}”`)} onPress={() => { menuBar.close(); void perform(() => open(e().link!)); }} hoverStyle={{ backgroundColor: page().shore }} style={{ width: 24, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center" }}><Symbol name="video.fill" size={11} color={accent()} /></View>
            </If>
          </View>
        )}
      </Each>
      <If when={rest()}>{(n) => <View role="button" accessibilityLabel={say(`还有 ${n()} 件，打开大窗口`, `${n()} more, open the window`)} onPress={() => props.more(props.day)} hoverStyle={{ backgroundColor: page().selected }} style={{ height: 24, paddingHorizontal: 8, borderRadius: 7, justifyContent: "center" }}><Text style={{ fontSize: 12, color: page().sub }}>{say(`还有 ${n()} 件`, `${n()} more`)}</Text></View>}</If>
    </View>
  );
}
