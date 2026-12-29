// 大窗口：一张纸质的历。细线、大日期，今天圈出来；日、周、月是同一张纸。点空白写一件，点日程看它，拖着改时间。
import { accent, Act, Desk, DeskBar, fade, inkOn, look, Nothing, page, perform, say, SearchBox, Segments, Symbol } from "atlas-sdk";
import { cleanup, computed, effect, type InputRef, keymap, linkedSignal, PanResponder, type PressEvent, Scroll, type ScrollRef, signal, Text, untracked, View } from "nsh";
import { saved } from "../shared/saved";
import { CalendarList, longDay, text, tint, weekday, whenText } from "./bits";
import { type Card, meant, Pop } from "./Cards";
import { atMinute, bars, blocks, minutesOf, plusDays, shift, stretch, under, weekOf, weeksOf } from "./grid";
import { allowed, asked, china, clock, covers, dayInfo, edit, type Event, events, find, first, found, last, monthKey, needMonth, noAccess, now, open, span, startOf, target, undo, unwant, want } from "./live";
import { sample } from "./sample";

type Mode = "day" | "week" | "month";
const mode = saved<Mode>("desk", "week");
const [HOUR, GUTTER, LANE, SIDE] = [52, 58, 22, 236];
/** 虚线框：正在写的，或者正拖着的会落在哪。 */
type Preview = { title: string; start: number; end: number; allDay: boolean };
/** 拖日程：挪几天、多少分钟；`edge` 是拖下边改长短。 */
interface Grab { move: (e: Event, days: number, minutes: number, edge?: boolean) => void; drop: (at: { x: number; y: number }) => void; stop: () => void; now: Event | null }

/** `id` 是打开就去哪：`event <编号> <开始>`、`day <那天>`，或者 `new`。 */
export function Planner(props: { id?: string }) {
  cleanup(() => { unwant("desk"); find(""); });
  const today = computed(() => startOf(now()));
  const [what, ...given] = (props.id ?? "").split(" ");
  const goal = signal<{ id: string; start: number } | null>(what === "event" ? { id: given.slice(0, -1).join(" "), start: Number(given.at(-1)) } : null);
  const at = signal(untracked(() => (what === "event" || what === "day" ? startOf(Number(given.at(-1))) : today())));
  const size = signal({ width: 1120, height: 760 });
  const card = signal<Card | null>(null);
  const drag = signal<{ event: Event; to: Preview } | null>(null);
  const word = signal("");
  /** 滚到几点：从搜索和菜单栏过来的，或者话里说了几点。 */
  const gaze = signal<{ to: number } | null>(goal() ? { to: minutesOf(goal()!.start) } : null);
  let finder: InputRef | undefined;
  const days = computed(() => (mode() === "day" ? [at()] : weekOf(at(), first())));
  const weeks = computed(() => weeksOf(at(), first()));
  const shown = computed(() => (mode() === "month" ? weeks().flat() : days()));
  /** 一天有多宽，窄了就少写点。 */
  const column = (left = 0) => (size().width - SIDE - left) / (mode() === "day" ? 1 : 7);
  /** 第一次用，还没问过系统：先看示例。 */
  const fresh = () => allowed() === false && !asked();
  effect(() => {
    const [from, to] = [shown()[0]!, plusDays(shown().at(-1)!, 1)];
    china();
    untracked(() => {
      want("desk", from, to);
      for (const day of new Set([from, at(), plusDays(to, -1)])) needMonth(day);
    });
  });
  // 要看的那场读到了，再打开它的卡片
  effect(() => {
    const [e, all] = [goal(), events()];
    const one = e && all.find((x) => x.id === e.id && x.start === e.start);
    if (one) untracked(() => { goal.set(null); card.set({ x: SIDE + GUTTER + column(GUTTER) * (Math.max(0, days().findIndex((d) => covers(one, d))) + 0.5), y: 190, event: { id: one.id, start: one.start } }); });
  });
  effect(() => {
    const typed = word();
    const timer = setTimeout(() => find(typed), typed.trim() ? 250 : 0);
    cleanup(() => clearTimeout(timer));
  });

  const close = () => { card.set(null); drag.set(null); };
  const turn = (n: number) => {
    close();
    if (mode() !== "month") return at.set(plusDays(at(), n * (mode() === "day" ? 1 : 7)));
    const d = new Date(at());
    at.set(new Date(d.getFullYear(), d.getMonth() + n, Math.min(d.getDate(), new Date(d.getFullYear(), d.getMonth() + n + 1, 0).getDate())).getTime());
  };
  const show = (next: Mode) => { close(); void perform(() => mode.set(next)); };
  const go = (day: number) => { close(); at.set(day); };
  const goTo = (e: Event) => { word.set(""); find(""); close(); at.set(startOf(e.start)); gaze.set(e.allDay ? null : { to: minutesOf(e.start) }); goal.set({ id: e.id, start: e.start }); };
  const write = (start: number, allDay: boolean, where: { x: number; y: number }) => {
    if (target()) card.set({ ...where, draft: { words: "", literal: false, base: { start, end: allDay ? start : start + 3_600_000, allDay, repeat: "" }, calendar: target()!.id, place: "", notes: "" } });
  };
  /** 没点在格子上：今天就从下一个整点开始，别的日子从九点。 */
  const blank = () => {
    const day = shown().includes(today()) ? today() : at();
    write(day === today() ? atMinute(day, (new Date().getHours() + 1) * 60) : atMinute(day, 540), false, { x: size().width / 2, y: 110 });
  };
  const showCard = (e: Event, press: PressEvent) => card.set({ x: press.pagePosition.x, y: press.pagePosition.y, event: { id: e.id, start: e.start } });
  const grab: Grab = {
    get now() { return drag()?.event ?? null; },
    move: (e, days, minutes, edge) => drag.set({ event: e, to: edge ? stretch(e, minutes) : shift(e, days, minutes) }),
    drop: (where) => void perform(async () => {
      const one = drag();
      if (!one) return; // 半路按了 Esc
      const { event: e, to: { start, end } } = one;
      if (start === e.start && end === e.end) return drag.set(null);
      const set = { start, end, allDay: e.allDay };
      if (e.repeats) return card.set({ ...where, ask: { event: e, set } });
      try { await edit(e, set); } finally { drag.set(null); }
    }),
    stop: () => drag.set(null),
  };
  const preview = (): Preview | null => { const c = card(); return drag()?.to ?? (c && "draft" in c ? meant(c.draft) : null); };
  // 写的话认出了别的日子，历也跟着翻过去
  effect(() => {
    const c = card();
    if (!c || !("draft" in c)) return;
    const { start, allDay, found } = meant(c.draft);
    untracked(() => {
      if (!shown().includes(startOf(start))) at.set(startOf(start));
      if (found && !allDay && gaze()?.to !== minutesOf(start)) gaze.set({ to: minutesOf(start) });
    });
  });

  // 刚做的事在下面留几秒，点一下就能撤销
  const seen = signal(untracked(last)?.n ?? 0);
  effect(() => {
    const n = last()?.n ?? 0;
    const timer = setTimeout(() => seen.set(Math.max(n, seen())), 8000);
    cleanup(() => clearTimeout(timer));
  });
  const back = () => perform(() => { seen.set(last()?.n ?? 0); close(); return undo(); });

  const here = { when: "always", scope: "window" } as const;
  keymap.bind("mod+1", () => show("day"), here);
  keymap.bind("mod+2", () => show("week"), here);
  keymap.bind("mod+3", () => show("month"), here);
  keymap.bind("mod+t", () => go(today()), here);
  keymap.bind("mod+[", () => turn(-1), here);
  keymap.bind("mod+]", () => turn(1), here);
  keymap.bind("mod+n", () => { if (allowed()) blank(); }, here);
  keymap.bind("mod+f", () => finder?.focus(), here);
  keymap.bind("mod+z", () => void back(), { when: "notEditing", scope: "window" });
  keymap.bind("escape", () => (card() || drag() ? close() : word.set("")), here);
  const title = () => text(mode() === "week" ? days()[3]! : at(), { year: "numeric", month: "long" });
  const note = () => (fresh() ? say("下面是示例", "This is a sample") : mode() === "month" ? "" : mode() === "day" ? longDay(at()) : `${text(days()[0]!, { month: "long", day: "numeric" })} – ${text(days()[6]!, { month: "long", day: "numeric" })}`);
  const turns = () => ({ day: [say("前一天", "Previous day"), say("后一天", "Next day")], week: [say("上一周", "Previous week"), say("下一周", "Next week")], month: [say("上个月", "Previous month"), say("下个月", "Next month")] })[mode()];

  return (
    <View style={{ flex: 1 }} onLayout={({ bounds }) => size.set(bounds.size)}>
      <Desk sideWidth={SIDE} side={
        <>
          <If when={allowed()}><View style={{ marginBottom: 8 }}><SearchBox handle={(node) => (finder = node)} label={say("搜全部日程", "Search all events")} value={word()} onChange={word.set} /></View></If>
          <Small at={at()} today={today()} shown={mode() === "month" ? [] : days()} pick={(day) => { word.set(""); go(day); }} />
          <CalendarList />
        </>
      }>
        <View style={{ flex: 1, backgroundColor: page().water }}>
          <DeskBar title={title()} note={note()}>
            <If when={!fresh()}>
              <Act bare title={turns()[0]!} symbol="chevron.left" onPress={() => turn(-1)} />
              <Act title={say("今天", "Today")} onPress={() => go(today())} />
              <Act bare title={turns()[1]!} symbol="chevron.right" onPress={() => turn(1)} />
              <Segments label={say("怎么看", "View")} value={mode()} options={[{ value: "day", title: say("日", "Day") }, { value: "week", title: say("周", "Week") }, { value: "month", title: say("月", "Month") }]} onChange={show} />
              <Act bare title={say("新建日程", "New event")} symbol="plus" disabled={!allowed() || !target()} onPress={blank} />
            </If>
          </DeskBar>
          <If when={fresh()}><Hello days={weekOf(today(), first())} column={(size().width - SIDE - GUTTER) / 7} today={today()} now={now()} /></If>
          <If when={allowed() === false && asked()}><Nothing symbol="calendar" title={say("还看不到你的日历", "Your calendars aren’t visible yet")} note={noAccess().text}><Act strong title={noAccess().button} onPress={() => perform(noAccess().run)} /></Nothing></If>
          <If when={allowed() !== false}>
            <If when={!word().trim()} else={<Results word={word().trim()} now={now()} open={goTo} />}>
              <If when={mode() !== "month"} else={<Month column={column()} weeks={weeks()} month={monthKey(at())} today={today()} now={now()} preview={preview()} grab={grab} look={showCard} add={(day, where) => write(day, true, where)} day={(day) => { at.set(day); show("day"); }} />}>
                <Each of={[mode()]} key={(m) => m}>{() => <Week events={events()} column={column(GUTTER)} days={days()} today={today()} now={now()} gaze={gaze()} preview={preview()} grab={grab} look={showCard} add={write} />}</Each>
              </If>
            </If>
          </If>
        </View>
      </Desk>
      <Each of={card() ? [card()!] : []} key={(c) => ("draft" in c ? "new" : "ask" in c ? `ask ${c.ask.event.id}` : `${c.event.id} ${c.event.start}`)}>
        {(c) => <Pop card={c()} size={size()} close={close} change={(draft) => card.set({ x: c().x, y: c().y, draft })} />}
      </Each>
      <If when={(last()?.n ?? 0) > seen() ? last() : undefined}>
        {(one) => (
          <View style={{ position: "absolute", left: SIDE, right: 0, bottom: 18, alignItems: "center", pointerEvents: "box-none" }}>
            <View style={{ maxWidth: 480, height: 44, paddingLeft: 18, paddingRight: 8, gap: 12, borderRadius: 22, flexDirection: "row", alignItems: "center", backgroundColor: page().water, boxShadow: `0 0 0 1px ${fade(page().text, 0.08)}, 0 8px 28px rgba(0, 0, 0, 0.24)` }}>
              <Text accessibilityLiveRegion="polite" style={{ flexShrink: 1, fontSize: 13, numberOfLines: 1, color: page().text }}>{one().text}</Text>
              <Act title={say("撤销", "Undo")} strong onPress={back} />
            </View>
          </View>
        )}
      </If>
    </View>
  );
}

/** 第一次打开：示例的一周，和为什么要读日历。没点“允许”以前系统不会弹窗。 */
function Hello(props: { days: number[]; column: number; today: number; now: number }) {
  return (
    <View style={{ flex: 1 }}>
      <View accessibilityElementsHidden style={{ flex: 1, opacity: 0.55, pointerEvents: "none" }}><Week events={sample(props.days)} column={props.column} days={props.days} today={props.today} now={props.now} gaze={{ to: 9.5 * 60 }} preview={null} look={() => {}} add={() => {}} /></View>
      <View style={{ position: "absolute", left: 24, right: 24, bottom: 28, alignItems: "center" }}>
        <View style={{ width: "100%", maxWidth: 460, padding: 22, gap: 14, borderRadius: 18, backgroundColor: page().water, boxShadow: `0 0 0 1px ${fade(page().text, 0.1)}, 0 18px 50px rgba(0, 0, 0, 0.28)` }}>
          <View style={{ gap: 6 }}>
            <Text role="header" style={{ fontSize: 17, lineHeight: 23, fontWeight: 700, color: page().text }}>{say("换成你自己的一周", "Make this your own week")}</Text>
            <Text style={{ fontSize: 13, lineHeight: 20, color: page().sub }}>{noAccess().text}</Text>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <Act strong title={noAccess().button} onPress={() => perform(noAccess().run)} />
            <Text style={{ flex: 1, fontSize: 12, lineHeight: 17, color: page().sub }}>{say("系统会再问你一次", "macOS will ask you once more")}</Text>
          </View>
        </View>
      </View>
    </View>
  );
}

/** 搜到的，以后的在前面。 */
function Results(props: { word: string; now: number; open: (e: Event) => void }) {
  const all = () => found() ?? [];
  const groups = () => [{ title: say("接下来", "Coming up"), of: all().filter((e) => e.end >= props.now) }, { title: say("以前的", "Earlier"), of: all().filter((e) => e.end < props.now) }].filter((g) => g.of.length);
  const year = (at: number) => new Date(at).getFullYear() !== new Date(props.now).getFullYear();
  return (
    <If when={found() === null || all().length} else={<Nothing symbol="magnifyingglass" title={say(`没有“${props.word}”`, `No results for “${props.word}”`)} note={say("找了往前八年、往后四年的标题、地点和备注。没勾上的日历不找", "Searched titles, locations and notes from 8 years back to 4 years ahead, in the calendars you have checked")} />}>
      <Scroll style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 22, paddingBottom: 28, gap: 2 }}>
          <Each of={groups()} key={(g) => g.title}>
            {(g) => (
              <>
                <Text role="header" style={{ paddingTop: 14, paddingBottom: 6, fontSize: 13, fontWeight: 600, color: page().sub }}>{g().title}</Text>
                <Each of={g().of} key={(e) => `${e.id} ${e.start}`}>
                  {(e) => (
                    <View role="button" accessibilityLabel={`${e().title} ${whenText(e())}`} onPress={() => props.open(e())} hoverStyle={{ backgroundColor: page().selected }} style={{ minHeight: 44, paddingVertical: 7, paddingHorizontal: 10, gap: 12, borderRadius: 9, flexDirection: "row", alignItems: "center" }}>
                      <View style={{ width: 118 }}>
                        <Text style={{ fontSize: 13, numberOfLines: 1, color: page().text }}>{longDay(e().start)}</Text>
                        <Text style={{ fontSize: 11, lineHeight: 15, numberOfLines: 1, fontVariant: ["tabular-nums"], color: page().sub }}>{`${year(e().start) ? `${new Date(e().start).getFullYear()} ` : ""}${span(e())}`}</Text>
                      </View>
                      <View style={{ width: 4, height: 28, borderRadius: 2, backgroundColor: tint(e()) }} />
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontSize: 13, fontWeight: 500, numberOfLines: 1, color: page().text }}>{e().title || say("没有名字", "Untitled")}</Text>
                        <Text style={{ fontSize: 11, lineHeight: 15, numberOfLines: 1, color: page().sub }}>{[e().calendar, e().place.startsWith("http") ? "" : e().place, e().repeats ? say("会重复，这是最近的一次", "repeats, nearest one shown") : ""].filter(Boolean).join(say("，", ", "))}</Text>
                      </View>
                    </View>
                  )}
                </Each>
              </>
            )}
          </Each>
        </View>
      </Scroll>
    </If>
  );
}

/** 按住拖。只点一下的不算拖，仍旧打开卡片。 */
function dragging(on: { move: (dx: number, dy: number) => void; drop: (at: { x: number; y: number }) => void; stop: () => void }) {
  let moved = false;
  const pan = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => void (moved = false),
    onPanResponderMove: (_, { dx, dy }) => {
      if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = true;
      on.move(dx, dy);
    },
    onPanResponderRelease: (e) => {
      if (moved) on.drop({ x: e.pageX, y: e.pageY });
      setTimeout(() => (moved = false), 0); // 松手以后还会来一次点击
    },
    onPanResponderTerminate: () => {
      if (moved) on.stop();
      moved = false;
    },
  });
  return { handlers: pan.panHandlers, clicked: () => !moved };
}

/** 左边的小月历。 */
function Small(props: { at: number; today: number; shown: number[]; pick: (day: number) => void }) {
  const month = linkedSignal(() => new Date(props.at).setDate(1));
  const weeks = () => weeksOf(month(), first());
  const turn = (n: number) => { const d = new Date(month()); month.set(new Date(d.getFullYear(), d.getMonth() + n, 1).getTime()); };
  return (
    <>
      <View style={{ height: 30, paddingLeft: 8, flexDirection: "row", alignItems: "center" }}>
        <Text style={{ flex: 1, fontSize: 13, fontWeight: 600, color: page().text }}>{text(month(), { year: "numeric", month: "long" })}</Text>
        <Act bare title={say("小月历往前翻", "Earlier month")} symbol="chevron.left" onPress={() => turn(-1)} />
        <Act bare title={say("小月历往后翻", "Later month")} symbol="chevron.right" onPress={() => turn(1)} />
      </View>
      <View style={{ flexDirection: "row" }}><Each of={weeks()[0]!}>{(day) => <Text style={{ flex: 1, textAlign: "center", fontSize: 10, lineHeight: 18, color: page().sub }}>{text(day(), { weekday: "narrow" })}</Text>}</Each></View>
      <Each of={weeks()} key={(week) => week[0]!}>
        {(week) => (
          <View style={{ height: 27, borderRadius: 8, flexDirection: "row", backgroundColor: props.shown.length > 1 && props.shown[0] === week()[0] ? page().selected : "transparent" }}>
            <Each of={week()}>
              {(day) => {
                const now = () => day() === props.today;
                const on = () => props.shown.length === 1 && props.shown[0] === day();
                return (
                  <View role="button" accessibilityLabel={longDay(day())} onPress={() => props.pick(day())} style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
                    <View hoverStyle={now() ? undefined : { backgroundColor: page().selected }} style={{ width: 23, height: 23, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: now() ? accent() : on() ? page().selected : "transparent" }}>
                      <Text style={{ fontSize: 12, fontVariant: ["tabular-nums"], fontWeight: now() ? 700 : 400, color: now() ? inkOn(accent()) : new Date(day()).getMonth() === new Date(month()).getMonth() ? page().text : fade(page().text, 0.4) }}>{String(new Date(day()).getDate())}</Text>
                    </View>
                  </View>
                );
              }}
            </Each>
          </View>
        )}
      </Each>
    </>
  );
}

/** 农历或节气，和休、班。 */
function Moon(props: { day: number }) {
  const info = () => dayInfo(props.day);
  return (
    <View style={{ flexDirection: "row", gap: 4, alignItems: "center" }}>
      <If when={info()?.moon}>{(moon) => <Text style={{ flexShrink: 1, fontSize: 10, lineHeight: 13, numberOfLines: 1, color: info()?.term ? accent() : page().sub }}>{info()?.term ?? moon()}</Text>}</If>
      <If when={info()?.off !== undefined}><Text accessibilityLabel={info()?.off ? say("放假", "Day off") : say("调休上班", "Work day")} style={{ fontSize: 10, lineHeight: 13, fontWeight: 700, color: info()?.off ? accent() : page().text }}>{info()?.off ? "休" : "班"}</Text></If>
    </View>
  );
}
function Figure(props: { day: number; today: boolean; size: number; faint?: boolean }) {
  return (
    <View style={{ minWidth: props.size * 1.6, height: props.size * 1.6, borderRadius: props.size, alignItems: "center", justifyContent: "center", backgroundColor: props.today ? accent() : "transparent" }}>
      <Text style={{ fontSize: props.size, fontVariant: ["tabular-nums"], fontWeight: props.today ? 700 : 400, color: props.today ? inkOn(accent()) : props.faint ? fade(page().text, 0.4) : page().text }}>{String(new Date(props.day).getDate())}</Text>
    </View>
  );
}
const held = (grab: Grab | undefined, e: Event) => grab?.now?.id === e.id && grab.now.start === e.start;
/** 一条横的：全天的，或者跨了几天的。 */
function Long(props: { event: Event; days: (dx: number, dy: number) => number; grab?: Grab; press: (press: PressEvent) => void }) {
  const drag = dragging({ move: (dx, dy) => { if (props.event.writable) props.grab?.move(props.event, props.days(dx, dy), 0); }, drop: (at) => props.grab?.drop(at), stop: () => props.grab?.stop() });
  return (
    <View {...drag.handlers} role="button" accessibilityLabel={`${props.event.title} ${span(props.event)}`} onPress={(press) => { if (drag.clicked()) props.press(press); }} hoverStyle={{ opacity: 0.85 }} style={{ opacity: held(props.grab, props.event) ? 0.35 : 1,  height: LANE - 3, marginHorizontal: 2, paddingHorizontal: 7, borderRadius: 5, justifyContent: "center", backgroundColor: fade(tint(props.event), look().dark ? 0.42 : 0.24) }}>
      <Text style={{ fontSize: 11, lineHeight: 15, fontWeight: 500, numberOfLines: 1, color: page().text }}>{props.event.title}</Text>
    </View>
  );
}

function Week(props: { events: Event[]; column: number; days: number[]; today: number; now: number; gaze: { to: number } | null; preview: Preview | null; grab?: Grab; look: (e: Event, press: PressEvent) => void; add: (start: number, allDay: boolean, where: { x: number; y: number }) => void }) {
  const line = () => page().shore;
  const long = computed(() => bars(props.events, props.days));
  const rows = () => Math.max(1, ...long().map((b) => b.lane + 1));
  const minute = () => minutesOf(props.now);
  const has = () => props.days.includes(props.today);
  let scroll: ScrollRef | undefined;
  const share = () => 100 / props.days.length;
  // 打开时就看得到现在；不是这几天就从早上八点看起
  effect(() => {
    const gaze = props.gaze;
    const top = untracked(() => (gaze ? Math.max(0, gaze.to / 60 - 1.5) * HOUR : has() ? Math.max(0, minute() / 60 - 2) * HOUR : 7.6 * HOUR));
    const timer = setTimeout(() => scroll?.scrollTo({ y: top, animated: false }), 0);
    cleanup(() => clearTimeout(timer));
  });
  const across = (index: number) => (dx: number) => Math.min(props.days.length - 1 - index, Math.max(-index, Math.round(dx / props.column)));
  return (
    <View style={{ flex: 1 }}>
      <View style={{ paddingLeft: GUTTER, height: 62, flexDirection: "row" }}>
        <Each of={props.days} key="index">
          {(day) => (
            <View style={{ flex: 1, paddingLeft: props.column < 90 ? 3 : 6, gap: props.column < 90 ? 3 : 5, flexDirection: "row", alignItems: "center", overflow: "hidden" }}>
              <Figure day={day()} today={day() === props.today} size={props.column < 90 ? 16 : 22} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ fontSize: 12, lineHeight: 15, numberOfLines: 1, fontWeight: day() === props.today ? 700 : 500, color: day() === props.today ? accent() : page().text }}>{weekday(day())}</Text>
                <Moon day={day()} />
              </View>
            </View>
          )}
        </Each>
      </View>
      <View style={{ maxHeight: LANE * 4 + 8, borderBottomWidth: 1, borderColor: line(), flexDirection: "row" }}>
        <Text style={{ width: GUTTER, paddingTop: 5, paddingRight: 8, textAlign: "right", fontSize: 10, color: page().sub }}>{say("全天", "All day")}</Text>
        <Scroll style={{ flex: 1, height: Math.min(4, rows()) * LANE + 7 }}>
          <View style={{ height: rows() * LANE + 7 }}>
            <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, flexDirection: "row" }}>
              <Each of={props.days} key="index">{(day) => <View role="button" accessibilityLabel={say(`${longDay(day())}，新建全天日程`, `New all-day event, ${longDay(day())}`)} onPress={(press) => props.add(day(), true, press.pagePosition)} style={{ flex: 1, borderLeftWidth: 1, borderColor: line(), backgroundColor: props.preview?.allDay && covers(props.preview, day()) ? fade(accent(), 0.16) : "transparent" }} />}</Each>
            </View>
            <Each of={long()} key={(b) => `${b.item.id} ${b.item.start}`}>
              {(b) => <View style={{ position: "absolute", top: 4 + b().lane * LANE, left: `${b().from * share()}%`, width: `${(b().to - b().from) * share()}%` }}><Long event={b().item} days={across(b().from)} grab={props.grab} press={(press) => props.look(b().item, press)} /></View>}
            </Each>
          </View>
        </Scroll>
      </View>
      <Scroll ref={scroll} style={{ flex: 1 }}>
        <View style={{ height: 24 * HOUR + 12, flexDirection: "row" }}>
          <View style={{ width: GUTTER }}>
            <Each of={Array.from({ length: 23 }, (_, i) => i + 1)}>
              {(hour) => <If when={!has() || Math.abs(hour() * 60 - minute()) > 13}><Text style={{ position: "absolute", right: 8, top: hour() * HOUR - 7, fontSize: 10, lineHeight: 14, fontVariant: ["tabular-nums"], color: page().sub }}>{`${String(hour()).padStart(2, "0")}:00`}</Text></If>}
            </Each>
            <If when={has()}><Text style={{ position: "absolute", right: 8, top: (minute() / 60) * HOUR - 7, fontSize: 10, lineHeight: 14, fontWeight: 700, fontVariant: ["tabular-nums"], color: accent() }}>{clock(props.now)}</Text></If>
          </View>
          <View style={{ flex: 1, height: 24 * HOUR }}>
            <Each of={Array.from({ length: 24 }, (_, i) => i + 1)}>{(hour) => <View style={{ position: "absolute", left: 0, right: 0, top: hour() * HOUR, height: 1, backgroundColor: line() }} />}</Each>
            <If when={has()}><View style={{ position: "absolute", left: 0, right: 0, top: (minute() / 60) * HOUR, height: 1, backgroundColor: fade(accent(), 0.35) }} /></If>
            <View style={{ flex: 1, flexDirection: "row" }}>
              <Each of={props.days} key="index">
                {(day, index) => (
                  <View
                    role="button"
                    accessibilityLabel={say(`${longDay(day())}，点空白新建日程`, `${longDay(day())}. Click an empty spot to add an event`)}
                    onPress={(press) => props.add(atMinute(day(), Math.min(1410, Math.floor(press.position.y / (HOUR / 2)) * 30)), false, press.pagePosition)}
                    style={{ flex: 1, borderLeftWidth: 1, borderColor: line(), backgroundColor: [0, 6].includes(new Date(day()).getDay()) ? fade(page().text, 0.022) : "transparent" }}
                  >
                    <Each of={blocks(props.events, day())} key={(b) => `${b.item.id} ${b.item.start}`}>
                      {(b) => <Piece event={b().item} wide={props.column / b().lanes} height={((b().bottom - b().top) / 60) * HOUR} over={b().item.end < props.now} grab={props.grab} days={across(index())} last={b().item.end <= plusDays(day(), 1)} press={(press) => props.look(b().item, press)} style={{ top: (b().top / 60) * HOUR, left: `${(b().lane / b().lanes) * 100}%`, width: `${100 / b().lanes}%` }} />}
                    </Each>
                    <If when={props.preview && !props.preview.allDay && covers(props.preview, day()) ? props.preview : null}>
                      {(next) => {
                        const box = () => blocks([next()], day())[0] ?? { top: 0, bottom: 60 };
                        return (
                          <View style={{ position: "absolute", left: 2, right: 2, top: (box().top / 60) * HOUR, height: ((box().bottom - box().top) / 60) * HOUR - 2, paddingHorizontal: 6, paddingVertical: 3, borderRadius: 6, borderWidth: 2, borderStyle: "dashed", borderColor: accent(), backgroundColor: fade(accent(), 0.12), overflow: "hidden", pointerEvents: "none" }}>
                            <Text style={{ fontSize: 11, lineHeight: 14, fontWeight: 600, numberOfLines: 1, color: page().text }}>{next().title || say("新日程", "New event")}</Text>
                            <If when={box().bottom - box().top >= 40}><Text style={{ fontSize: 10, lineHeight: 13, numberOfLines: 1, fontVariant: ["tabular-nums"], color: page().text }}>{span(next())}</Text></If>
                          </View>
                        );
                      }}
                    </If>
                    <If when={day() === props.today}><View style={{ position: "absolute", left: -1, right: 0, top: (minute() / 60) * HOUR - 0.5, height: 2, backgroundColor: accent(), pointerEvents: "none" }}><View style={{ position: "absolute", left: -4, top: -3, width: 8, height: 8, borderRadius: 4, backgroundColor: accent() }} /></View></If>
                  </View>
                )}
              </Each>
            </View>
          </View>
        </View>
      </Scroll>
    </View>
  );
}
function Piece(props: { event: Event; wide: number; height: number; over: boolean; days: (dx: number) => number; /** 结束在这一天，下边能拖。 */ last: boolean; grab?: Grab; press: (press: PressEvent) => void; style: { top: number; left: `${number}%`; width: `${number}%` } }) {
  const e = () => props.event;
  const minutes = (dy: number) => (dy / HOUR) * 60;
  const end = { drop: (at: { x: number; y: number }) => props.grab?.drop(at), stop: () => props.grab?.stop() };
  const whole = dragging({ move: (dx, dy) => { if (e().writable) props.grab?.move(e(), props.days(dx), Math.abs(dy) < 6 ? 0 : minutes(dy)); }, ...end });
  const edge = dragging({ move: (_, dy) => props.grab?.move(e(), 0, minutes(dy), true), ...end });
  return (
    <View style={{ position: "absolute", ...props.style, height: props.height, paddingLeft: 2, paddingRight: 2, paddingBottom: 2, opacity: held(props.grab, e()) ? 0.35 : props.over ? 0.62 : 1 }}>
      <View {...whole.handlers} role="button" accessibilityLabel={`${e().title} ${span(e())}`} onPress={(press) => { if (whole.clicked()) props.press(press); }} hoverStyle={{ opacity: 0.85 }} style={{ flex: 1, borderRadius: 6, overflow: "hidden", flexDirection: "row", backgroundColor: page().water }}>
        <View style={{ width: 3, backgroundColor: tint(e()) }} />
        <View style={{ flex: 1, paddingHorizontal: 6, paddingTop: props.height < 30 ? 2 : 4, gap: 1, backgroundColor: fade(tint(e()), look().dark ? 0.3 : 0.16) }}>
          <Text style={{ fontSize: 12, lineHeight: 15, fontWeight: 600, numberOfLines: props.height < 48 ? 1 : props.height < 76 ? 2 : 3, color: page().text }}>{e().title}</Text>
          <If when={props.height >= 40 && props.wide >= 48}><Text style={{ fontSize: 10, lineHeight: 13, numberOfLines: 1, fontVariant: ["tabular-nums"], color: page().text }}>{props.wide < 90 ? clock(e().start) : span(e())}</Text></If>
          <If when={props.height >= 76 && props.wide >= 90 && e().place && !e().place.startsWith("http")}><Text style={{ fontSize: 10, lineHeight: 13, numberOfLines: 1, color: page().text }}>{e().place}</Text></If>
        </View>
      </View>
      <If when={props.grab && props.last && e().writable}><View {...edge.handlers} testID={`edge ${e().id}`} style={{ position: "absolute", left: 6, right: 6, bottom: 0, height: Math.min(8, props.height / 3), cursor: "ns-resize" }} /></If>
    </View>
  );
}

function Month(props: { column: number; weeks: number[][]; month: string; today: number; now: number; preview: Preview | null; grab: Grab; look: (e: Event, press: PressEvent) => void; add: (day: number, where: { x: number; y: number }) => void; day: (day: number) => void }) {
  const height = signal(560);
  const across = (dx: number, dy: number) => Math.round(dx / props.column) + 7 * Math.round(dy / (height() / props.weeks.length));
  const fit = () => Math.max(1, Math.floor((height() / props.weeks.length - 38) / LANE));
  return (
    <View style={{ flex: 1 }}>
      <View style={{ height: 24, flexDirection: "row" }}><Each of={props.weeks[0]!} key="index">{(day) => <Text style={{ flex: 1, paddingLeft: 10, fontSize: 12, fontWeight: 500, color: page().sub }}>{weekday(day())}</Text>}</Each></View>
      <View style={{ flex: 1 }} onLayout={({ bounds }) => height.set(bounds.size.height)}>
        <Each of={props.weeks} key="index">
          {(week) => {
            const long = computed(() => bars(events(), week()));
            const cells = computed(() => week().map((day, i) => {
              const own = under(events(), day, i, long());
              const above = long().filter((b) => b.from <= i && i < b.to);
              return { own, above, rows: Math.max(0, ...[...own, ...above].map((x) => x.lane + 1)) };
            }));
            // 有一天放不下，这一周都让出最后一行写“还有几件”
            const room = () => (cells().some((c) => c.rows > fit()) ? fit() - 1 : fit());
            return (
              <View style={{ flex: 1, borderTopWidth: 1, borderColor: page().shore, overflow: "hidden" }}>
                <View style={{ flex: 1, flexDirection: "row" }}>
                  <Each of={week()} key="index">
                    {(day, i) => {
                      const cell = () => cells()[i()]!;
                      const rest = () => [...cell().own, ...cell().above].filter((x) => x.lane >= room()).length;
                      return (
                        <View role="button" accessibilityLabel={say(`${longDay(day())}，点空白新建日程`, `${longDay(day())}. Click to add an event`)} onPress={(press) => props.add(day(), press.pagePosition)} style={{ flex: 1, borderLeftWidth: i() ? 1 : 0, borderColor: page().shore, backgroundColor: props.preview && covers(props.preview, day()) ? fade(accent(), 0.16) : [0, 6].includes(new Date(day()).getDay()) ? fade(page().text, 0.022) : "transparent" }}>
                          <View style={{ height: 34, paddingLeft: 5, paddingRight: 6, gap: 4, flexDirection: "row", alignItems: "center" }}>
                            <View role="button" accessibilityLabel={say(`看${longDay(day())}`, `Show ${longDay(day())}`)} onPress={() => props.day(day())} hoverStyle={{ opacity: 0.6 }}><Figure day={day()} today={day() === props.today} size={15} faint={monthKey(day()) !== props.month} /></View>
                            <Moon day={day()} />
                          </View>
                          <Each of={cell().own.filter((x) => x.lane < room())} key={(x) => `${x.item.id} ${x.item.start}`}>
                            {(x) => (
                              <Dot event={x().item} top={36 + x().lane * LANE} clock={props.column >= 100} over={x().item.end < props.now} days={across} grab={props.grab} press={(press) => props.look(x().item, press)} />
                            )}
                          </Each>
                          <If when={rest()}>{(n) => <View role="button" accessibilityLabel={say(`还有 ${n()} 件，看这一天`, `${n()} more, show the day`)} onPress={() => props.day(day())} hoverStyle={{ backgroundColor: page().selected }} style={{ position: "absolute", left: 2, right: 2, top: 36 + room() * LANE, height: LANE - 3, paddingHorizontal: 7, borderRadius: 5, justifyContent: "center" }}><Text style={{ fontSize: 11, lineHeight: 15, numberOfLines: 1, color: page().sub }}>{say(`还有 ${n()} 件`, `${n()} more`)}</Text></View>}</If>
                        </View>
                      );
                    }}
                  </Each>
                </View>
                <Each of={long().filter((b) => b.lane < room())} key={(b) => `${b.item.id} ${b.item.start}`}>
                  {(b) => <View style={{ position: "absolute", top: 36 + b().lane * LANE, left: `${(b().from / 7) * 100}%`, width: `${((b().to - b().from) / 7) * 100}%` }}><Long event={b().item} days={across} grab={props.grab} press={(press) => props.look(b().item, press)} /></View>}
                </Each>
              </View>
            );
          }}
        </Each>
      </View>
    </View>
  );
}
/** 月视图里有钟点的一件。 */
function Dot(props: { event: Event; top: number; clock: boolean; over: boolean; days: (dx: number, dy: number) => number; grab: Grab; press: (press: PressEvent) => void }) {
  const e = () => props.event;
  const drag = dragging({ move: (dx, dy) => { if (e().writable) props.grab.move(e(), props.days(dx, dy), 0); }, drop: (at) => props.grab.drop(at), stop: () => props.grab.stop() });
  return (
    <View {...drag.handlers} role="button" accessibilityLabel={`${e().title} ${span(e())}`} onPress={(press) => { if (drag.clicked()) props.press(press); }} hoverStyle={{ backgroundColor: page().selected }} style={{ position: "absolute", left: 2, right: 2, top: props.top, height: LANE - 3, paddingHorizontal: 5, gap: 5, borderRadius: 5, flexDirection: "row", alignItems: "center", opacity: held(props.grab, e()) ? 0.35 : props.over ? 0.62 : 1 }}>
      <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: tint(e()) }} />
      <Text style={{ flex: 1, fontSize: 11, lineHeight: 15, numberOfLines: 1, color: page().text }}>{e().title}</Text>
      <If when={props.clock}><Text style={{ fontSize: 10, lineHeight: 15, fontVariant: ["tabular-nums"], color: page().sub }}>{clock(e().start)}</Text></If>
    </View>
  );
}
