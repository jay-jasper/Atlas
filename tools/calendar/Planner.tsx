// 大窗口：一张纸质周历。细线、大日期，今天圈出来；翻到月视图也是同一张纸。点空白写一件，点日程看它。
import { accent, Act, Desk, DeskBar, fade, inkOn, look, Nothing, page, perform, say, Segments, SideHead, Symbol } from "atlas-sdk";
import { cleanup, computed, effect, keymap, linkedSignal, type PressEvent, Scroll, type ScrollRef, signal, Text, untracked, View } from "nsh";
import { Input, TimeField } from "nsh/base";
import { saved } from "../shared/saved";
import { atMinute, bars, blocks, endAt, minutesOf, plusDays, under, weekOf, weeksOf } from "./grid";
import { allowed, calendars, clock, covers, dayInfo, type Event, events, first, hidden, monthKey, needMonth, noAccess, open, send, showCalendar, span, startOf, unwant, want } from "./live";

type Mode = "week" | "month";
const mode = saved<Mode>("desk", "week");
const [HOUR, GUTTER, LANE, SIDE, CARD] = [52, 58, 22, 236, 308];
interface Draft { title: string; start: number; end: number; allDay: boolean; calendar: string }
/** 打开着的小卡片：看一个日程，或者写一个新的。`x`、`y` 是点在哪。 */
type Card = { x: number; y: number } & ({ event: { id: string; start: number } } | { draft: Draft });

const lang = () => (look().chinese ? "zh-CN" : "en-US");
const text = (at: number, how: Intl.DateTimeFormatOptions) => new Date(at).toLocaleDateString(lang(), how);
const weekday = (at: number) => text(at, { weekday: "short" });
const longDay = (at: number) => text(at, { month: "long", day: "numeric", weekday: "short" });
const tint = (e: { color: string }) => (/^#[0-9a-f]{6}$/i.test(e.color) ? e.color : "#888888");
const fromText = (value: string) => { const [h, m] = value.split(":").map(Number) as [number, number]; return h * 60 + m; };

export function Planner() {
  const now = signal(Date.now());
  const timer = setInterval(() => now.set(Date.now()), 20_000);
  cleanup(() => { clearInterval(timer); unwant("desk"); });
  const today = computed(() => startOf(now()));
  const at = signal(untracked(today));
  const size = signal({ width: 1120, height: 760 });
  /** 一天有多宽，窄了就少写点。236 是左边那一栏。 */
  const column = (left = 0) => (size().width - 236 - left) / 7;
  const card = signal<Card | null>(null);
  const days = computed(() => weekOf(at(), first()));
  const weeks = computed(() => weeksOf(at(), first()));
  const shown = computed(() => (mode() === "week" ? days() : weeks().flat()));
  untracked(() => { if (!allowed()) void send({ ask: true }); });
  effect(() => {
    const [from, to] = [shown()[0]!, plusDays(shown().at(-1)!, 1)];
    untracked(() => {
      want("desk", from, to);
      for (const day of new Set([from, at(), plusDays(to, -1)])) needMonth(day);
    });
  });
  const turn = (n: number) => {
    card.set(null);
    if (mode() === "week") return at.set(plusDays(at(), n * 7));
    const d = new Date(at());
    at.set(new Date(d.getFullYear(), d.getMonth() + n, Math.min(d.getDate(), new Date(d.getFullYear(), d.getMonth() + n + 1, 0).getDate())).getTime());
  };
  const show = (next: Mode) => { card.set(null); void perform(() => mode.set(next)); };
  const target = () => calendars().find((c) => c.writable && c.default) ?? calendars().find((c) => c.writable);
  const write = (start: number, allDay: boolean, where: { x: number; y: number }) => card.set({ ...where, draft: { title: "", start, end: allDay ? start : start + 3_600_000, allDay, calendar: target()?.id ?? "" } });
  /** 没点在格子上：今天就从下一个整点开始，别的日子从九点。 */
  const fresh = () => {
    const day = shown().includes(today()) ? today() : at();
    write(day === today() ? atMinute(day, (new Date().getHours() + 1) * 60) : atMinute(day, 540), false, { x: size().width / 2, y: 110 });
  };
  const showCard = (e: Event, press: PressEvent) => card.set({ x: press.pagePosition.x, y: press.pagePosition.y, event: { id: e.id, start: e.start } });
  const here = { when: "always", scope: "window" } as const;
  keymap.bind("mod+1", () => show("week"), here);
  keymap.bind("mod+2", () => show("month"), here);
  keymap.bind("mod+t", () => at.set(today()), here);
  keymap.bind("mod+[", () => turn(-1), here);
  keymap.bind("mod+]", () => turn(1), here);
  keymap.bind("mod+n", () => { if (allowed() && target()) fresh(); }, here);
  keymap.bind("escape", () => card.set(null), here);
  const title = () => text(mode() === "week" ? days()[3]! : at(), { year: "numeric", month: "long" });
  const note = () => (mode() === "month" ? "" : `${text(days()[0]!, { month: "long", day: "numeric" })} – ${text(days()[6]!, { month: "long", day: "numeric" })}`);

  return (
    <View style={{ flex: 1 }} onLayout={({ bounds }) => size.set(bounds.size)}>
      <Desk sideWidth={SIDE} side={<Side at={at()} today={today()} week={mode() === "week" ? days() : []} pick={(day) => { card.set(null); at.set(day); }} />}>
        <View style={{ flex: 1, backgroundColor: page().water }}>
          <DeskBar title={title()} note={note()}>
            <Act bare title={mode() === "week" ? say("上一周", "Previous week") : say("上个月", "Previous month")} symbol="chevron.left" onPress={() => turn(-1)} />
            <Act title={say("今天", "Today")} onPress={() => at.set(today())} />
            <Act bare title={mode() === "week" ? say("下一周", "Next week") : say("下个月", "Next month")} symbol="chevron.right" onPress={() => turn(1)} />
            <Segments label={say("怎么看", "View")} value={mode()} options={[{ value: "week", title: say("周", "Week") }, { value: "month", title: say("月", "Month") }]} onChange={show} />
            <Act bare title={say("新建日程", "New event")} symbol="plus" disabled={!allowed() || !target()} onPress={fresh} />
          </DeskBar>
          <If when={allowed() !== false} else={<Nothing symbol="calendar" title={say("还看不到你的日历", "Your calendars aren’t visible yet")} note={noAccess().text}><Act strong title={noAccess().button} onPress={() => perform(noAccess().run)} /></Nothing>}>
            <If when={mode() === "week"} else={<Month column={column()} weeks={weeks()} month={monthKey(at())} today={today()} now={now()} look={showCard} add={(day, where) => { if (target()) write(day, true, where); }} day={(day) => { at.set(day); show("week"); }} />}>
              <Week column={column(GUTTER)} days={days()} today={today()} now={now()} draft={card() && "draft" in card()! ? (card() as { draft: Draft }).draft : null} look={showCard} add={(start, allDay, where) => { if (target()) write(start, allDay, where); }} />
            </If>
          </If>
        </View>
      </Desk>
      <Each of={card() ? [card()!] : []} key={(c) => ("draft" in c ? "new" : `${c.event.id} ${c.event.start}`)}>
        {(c) => <Pop card={c()} size={size()} close={() => card.set(null)} change={(draft) => card.set({ x: c().x, y: c().y, draft })} />}
      </Each>
    </View>
  );
}

/** 左边：小月历，和每份日历看不看。 */
function Side(props: { at: number; today: number; week: number[]; pick: (day: number) => void }) {
  const month = linkedSignal(() => new Date(props.at).setDate(1));
  const weeks = () => weeksOf(month(), first());
  const turn = (n: number) => { const d = new Date(month()); month.set(new Date(d.getFullYear(), d.getMonth() + n, 1).getTime()); };
  const accounts = () => [...new Set(calendars().map((c) => c.account))];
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
          <View style={{ height: 27, borderRadius: 8, flexDirection: "row", backgroundColor: props.week[0] === week()[0] ? page().selected : "transparent" }}>
            <Each of={week()}>
              {(day) => {
                const now = () => day() === props.today;
                return (
                  <View role="button" accessibilityLabel={longDay(day())} onPress={() => props.pick(day())} style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
                    <View hoverStyle={now() ? undefined : { backgroundColor: page().selected }} style={{ width: 23, height: 23, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: now() ? accent() : "transparent" }}>
                      <Text style={{ fontSize: 12, fontVariant: ["tabular-nums"], fontWeight: now() ? 700 : 400, color: now() ? inkOn(accent()) : new Date(day()).getMonth() === new Date(month()).getMonth() ? page().text : fade(page().text, 0.4) }}>{String(new Date(day()).getDate())}</Text>
                    </View>
                  </View>
                );
              }}
            </Each>
          </View>
        )}
      </Each>
      <Each of={accounts()}>
        {(account) => (
          <>
            <SideHead>{account() || say("日历", "Calendars")}</SideHead>
            <Each of={calendars().filter((c) => c.account === account())} key={(c) => c.id}>
              {(c) => {
                const on = () => !hidden().includes(c().id);
                return (
                  <View role="checkbox" accessibilityLabel={c().title} accessibilityState={{ checked: on() }} onPress={() => void perform(() => showCalendar(c().id, !on()))} hoverStyle={{ backgroundColor: page().selected }} style={{ height: 28, paddingHorizontal: 10, gap: 9, borderRadius: 8, flexDirection: "row", alignItems: "center" }}>
                    <View style={{ width: 15, height: 15, borderRadius: 4, borderWidth: 2, borderColor: tint(c()), backgroundColor: on() ? tint(c()) : "transparent", alignItems: "center", justifyContent: "center" }}>
                      <If when={on()}><Text style={{ fontSize: 10, lineHeight: 12, fontWeight: 700, color: inkOn(tint(c())) }}>✓</Text></If>
                    </View>
                    <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: on() ? page().text : page().sub }}>{c().title}</Text>
                  </View>
                );
              }}
            </Each>
          </>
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
/** 一条横的：全天的，或者跨了几天的。 */
function Long(props: { event: Event; press: (press: PressEvent) => void }) {
  return (
    <View role="button" accessibilityLabel={`${props.event.title} ${span(props.event)}`} onPress={props.press} hoverStyle={{ opacity: 0.85 }} style={{ height: LANE - 3, marginHorizontal: 2, paddingHorizontal: 7, borderRadius: 5, justifyContent: "center", backgroundColor: fade(tint(props.event), look().dark ? 0.42 : 0.24) }}>
      <Text style={{ fontSize: 11, lineHeight: 15, fontWeight: 500, numberOfLines: 1, color: page().text }}>{props.event.title}</Text>
    </View>
  );
}

function Week(props: { column: number; days: number[]; today: number; now: number; draft: Draft | null; look: (e: Event, press: PressEvent) => void; add: (start: number, allDay: boolean, where: { x: number; y: number }) => void }) {
  const line = () => page().shore;
  const long = computed(() => bars(events(), props.days));
  const rows = () => Math.max(1, ...long().map((b) => b.lane + 1));
  const minute = () => minutesOf(props.now);
  const has = () => props.days.includes(props.today);
  let scroll: ScrollRef | undefined;
  // 打开时就看得到现在；不是这一周就从早上八点看起
  untracked(() => { const top = has() ? Math.max(0, minute() / 60 - 2) * HOUR : 7.6 * HOUR; setTimeout(() => scroll?.scrollTo({ y: top, animated: false }), 0); });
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
              <Each of={props.days} key="index">{(day) => <View role="button" accessibilityLabel={say(`${longDay(day())}，新建全天日程`, `New all-day event, ${longDay(day())}`)} onPress={(press) => props.add(day(), true, press.pagePosition)} style={{ flex: 1, borderLeftWidth: 1, borderColor: line() }} />}</Each>
            </View>
            <Each of={long()} key={(b) => `${b.item.id} ${b.item.start}`}>
              {(b) => <View style={{ position: "absolute", top: 4 + b().lane * LANE, left: `${(b().from / 7) * 100}%`, width: `${((b().to - b().from) / 7) * 100}%` }}><Long event={b().item} press={(press) => props.look(b().item, press)} /></View>}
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
                {(day) => (
                  <View
                    role="button"
                    accessibilityLabel={say(`${longDay(day())}，点空白新建日程`, `${longDay(day())}. Click an empty spot to add an event`)}
                    onPress={(press) => props.add(atMinute(day(), Math.min(1410, Math.floor(press.position.y / (HOUR / 2)) * 30)), false, press.pagePosition)}
                    style={{ flex: 1, borderLeftWidth: 1, borderColor: line(), backgroundColor: [0, 6].includes(new Date(day()).getDay()) ? fade(page().text, 0.022) : "transparent" }}
                  >
                    <Each of={blocks(events(), day())} key={(b) => `${b.item.id} ${b.item.start}`}>
                      {(b) => <Piece event={b().item} wide={props.column / b().lanes} height={((b().bottom - b().top) / 60) * HOUR} over={b().item.end < props.now} press={(press) => props.look(b().item, press)} style={{ top: (b().top / 60) * HOUR, left: `${(b().lane / b().lanes) * 100}%`, width: `${100 / b().lanes}%` }} />}
                    </Each>
                    <If when={props.draft && !props.draft.allDay && covers(props.draft as unknown as Event, day()) ? props.draft : null}>
                      {(draft) => {
                        const box = () => blocks([{ ...draft(), allDay: false }], day())[0];
                        return (
                          <View style={{ position: "absolute", left: 2, right: 2, top: ((box()?.top ?? 0) / 60) * HOUR, height: (((box()?.bottom ?? 60) - (box()?.top ?? 0)) / 60) * HOUR - 2, paddingHorizontal: 6, paddingVertical: 3, borderRadius: 6, borderWidth: 2, borderStyle: "dashed", borderColor: accent(), backgroundColor: fade(accent(), 0.12), overflow: "hidden" }}>
                            <Text style={{ fontSize: 11, lineHeight: 14, fontWeight: 600, numberOfLines: 1, color: page().text }}>{draft().title || say("新日程", "New event")}</Text>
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
function Piece(props: { event: Event; wide: number; height: number; over: boolean; press: (press: PressEvent) => void; style: { top: number; left: `${number}%`; width: `${number}%` } }) {
  const e = () => props.event;
  return (
    <View style={{ position: "absolute", ...props.style, height: props.height, paddingLeft: 2, paddingRight: 2, paddingBottom: 2, opacity: props.over ? 0.62 : 1 }}>
      <View role="button" accessibilityLabel={`${e().title} ${span(e())}`} onPress={props.press} hoverStyle={{ opacity: 0.85 }} style={{ flex: 1, borderRadius: 6, overflow: "hidden", flexDirection: "row", backgroundColor: page().water }}>
        <View style={{ width: 3, backgroundColor: tint(e()) }} />
        <View style={{ flex: 1, paddingHorizontal: 6, paddingTop: props.height < 30 ? 2 : 4, gap: 1, backgroundColor: fade(tint(e()), look().dark ? 0.3 : 0.16) }}>
          <Text style={{ fontSize: 12, lineHeight: 15, fontWeight: 600, numberOfLines: props.height < 48 ? 1 : props.height < 76 ? 2 : 3, color: page().text }}>{e().title}</Text>
          <If when={props.height >= 40 && props.wide >= 48}><Text style={{ fontSize: 10, lineHeight: 13, numberOfLines: 1, fontVariant: ["tabular-nums"], color: page().text }}>{props.wide < 90 ? clock(e().start) : span(e())}</Text></If>
          <If when={props.height >= 76 && props.wide >= 90 && e().place && !e().place.startsWith("http")}><Text style={{ fontSize: 10, lineHeight: 13, numberOfLines: 1, color: page().text }}>{e().place}</Text></If>
        </View>
      </View>
    </View>
  );
}

function Month(props: { column: number; weeks: number[][]; month: string; today: number; now: number; look: (e: Event, press: PressEvent) => void; add: (day: number, where: { x: number; y: number }) => void; day: (day: number) => void }) {
  const height = signal(560);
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
                        <View role="button" accessibilityLabel={say(`${longDay(day())}，点空白新建日程`, `${longDay(day())}. Click to add an event`)} onPress={(press) => props.add(day(), press.pagePosition)} style={{ flex: 1, borderLeftWidth: i() ? 1 : 0, borderColor: page().shore, backgroundColor: [0, 6].includes(new Date(day()).getDay()) ? fade(page().text, 0.022) : "transparent" }}>
                          <View style={{ height: 34, paddingLeft: 5, paddingRight: 6, gap: 4, flexDirection: "row", alignItems: "center" }}>
                            <View role="button" accessibilityLabel={say(`看${longDay(day())}这一周`, `Show the week of ${longDay(day())}`)} onPress={() => props.day(day())} hoverStyle={{ opacity: 0.6 }}><Figure day={day()} today={day() === props.today} size={15} faint={monthKey(day()) !== props.month} /></View>
                            <Moon day={day()} />
                          </View>
                          <Each of={cell().own.filter((x) => x.lane < room())} key={(x) => `${x.item.id} ${x.item.start}`}>
                            {(x) => (
                              <View role="button" accessibilityLabel={`${x().item.title} ${span(x().item)}`} onPress={(press) => props.look(x().item, press)} hoverStyle={{ backgroundColor: page().selected }} style={{ position: "absolute", left: 2, right: 2, top: 36 + x().lane * LANE, height: LANE - 3, paddingHorizontal: 5, gap: 5, borderRadius: 5, flexDirection: "row", alignItems: "center", opacity: x().item.end < props.now ? 0.62 : 1 }}>
                                <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: tint(x().item) }} />
                                <Text style={{ flex: 1, fontSize: 11, lineHeight: 15, numberOfLines: 1, color: page().text }}>{x().item.title}</Text>
                                <If when={props.column >= 100}><Text style={{ fontSize: 10, lineHeight: 15, fontVariant: ["tabular-nums"], color: page().sub }}>{clock(x().item.start)}</Text></If>
                              </View>
                            )}
                          </Each>
                          <If when={rest()}>{(n) => <View role="button" accessibilityLabel={say(`还有 ${n()} 件，看这一周`, `${n()} more, show the week`)} onPress={() => props.day(day())} hoverStyle={{ backgroundColor: page().selected }} style={{ position: "absolute", left: 2, right: 2, top: 36 + room() * LANE, height: LANE - 3, paddingHorizontal: 7, borderRadius: 5, justifyContent: "center" }}><Text style={{ fontSize: 11, lineHeight: 15, numberOfLines: 1, color: page().sub }}>{say(`还有 ${n()} 件`, `${n()} more`)}</Text></View>}</If>
                        </View>
                      );
                    }}
                  </Each>
                </View>
                <Each of={long().filter((b) => b.lane < room())} key={(b) => `${b.item.id} ${b.item.start}`}>
                  {(b) => <View style={{ position: "absolute", top: 36 + b().lane * LANE, left: `${(b().from / 7) * 100}%`, width: `${((b().to - b().from) / 7) * 100}%` }}><Long event={b().item} press={(press) => props.look(b().item, press)} /></View>}
                </Each>
              </View>
            );
          }}
        </Each>
      </View>
    </View>
  );
}

/** 哪天、几点到几点。 */
function Times(props: { start: number; end: number; allDay: boolean; onChange: (next: { start: number; end: number; allDay: boolean }) => void }) {
  const now = () => ({ start: props.start, end: props.end, allDay: props.allDay });
  const shift = (days: number) => props.onChange({ ...now(), start: plusDays(props.start, days), end: plusDays(props.end, days) });
  const field = { height: 30, paddingHorizontal: 8, borderRadius: 8, flexDirection: "row", alignItems: "center", backgroundColor: page().selected } as const;
  const part = { fontSize: 13, color: page().text, fontVariant: ["tabular-nums"] } as { fontSize: number; color: string };
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
        <Act bare title={say("提前一天", "One day earlier")} symbol="chevron.left" onPress={() => shift(-1)} />
        <Text style={{ flex: 1, textAlign: "center", fontSize: 13, fontWeight: 500, color: page().text }}>{longDay(props.start)}</Text>
        <Act bare title={say("推后一天", "One day later")} symbol="chevron.right" onPress={() => shift(1)} />
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <If when={!props.allDay}>
          <TimeField accessibilityLabel={say("开始", "Starts")} value={clock(props.start)} onChange={({ value }) => { const start = atMinute(props.start, fromText(value)); props.onChange({ start, end: start + props.end - props.start, allDay: false }); }} style={field} segmentClass="px-0.5 rounded focus:bg-[#8883]" segmentStyle={part} separatorStyle={part} />
          <Text style={{ fontSize: 13, color: page().sub }}>–</Text>
          <TimeField accessibilityLabel={say("结束", "Ends")} value={clock(props.end)} onChange={({ value }) => props.onChange({ ...now(), end: endAt(props.start, props.end, fromText(value)) })} style={field} segmentClass="px-0.5 rounded focus:bg-[#8883]" segmentStyle={part} separatorStyle={part} />
        </If>
        <View style={{ flex: 1 }} />
        <Act title={say("全天", "All day")} on={props.allDay} onPress={() => props.onChange(props.allDay ? { start: atMinute(props.start, 540), end: atMinute(props.start, 600), allDay: false } : { start: startOf(props.start), end: startOf(props.start), allDay: true })} />
      </View>
    </View>
  );
}

/** 点在哪就在哪旁边打开的小卡片，不出窗口。 */
function Pop(props: { card: Card; size: { width: number; height: number }; close: () => void; change: (draft: Draft) => void }) {
  const height = signal(260);
  const left = () => { const { x } = props.card; return x + 14 + CARD < props.size.width - 10 ? x + 14 : Math.max(10, x - 14 - CARD); };
  const top = () => Math.max(10, Math.min(props.card.y - 40, props.size.height - height() - 14));
  return (
    <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }}>
      <View role="button" accessibilityLabel={say("关掉", "Close")} onPress={props.close} style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }} />
      <View role="dialog" class={look().font} onPress={() => {}} onLayout={({ bounds }) => height.set(bounds.size.height)} style={{ position: "absolute", left: left(), top: top(), width: CARD, maxHeight: props.size.height - 20, borderRadius: 14, overflow: "hidden", backgroundColor: page().water, boxShadow: `0 0 0 1px ${fade(page().text, 0.1)}, 0 14px 40px rgba(0, 0, 0, 0.28)` }}>
        <If when={"draft" in props.card} else={<Details at={(props.card as { event: { id: string; start: number } }).event} close={props.close} />}>
          <Compose draft={(props.card as { draft: Draft }).draft} change={props.change} close={props.close} />
        </If>
      </View>
    </View>
  );
}

function Compose(props: { draft: Draft; change: (draft: Draft) => void; close: () => void }) {
  const d = () => props.draft;
  const add = () => perform(async () => {
    await send({ create: { ...d(), title: d().title.trim() || say("新日程", "New event") } });
    props.close();
  });
  return (
    <View style={{ padding: 16, gap: 14 }}>
      <Input autoFocus autoCorrect={false} accessibilityLabel={say("要做什么", "Title")} placeholder={say("要做什么", "What’s happening")} value={d().title} onChange={({ value }) => props.change({ ...d(), title: value })} onSubmit={() => void add()} style={{ height: 32, fontSize: 17, fontWeight: 600, color: page().text, placeholderColor: page().sub, outlineWidth: 0 }} />
      <Times start={d().start} end={d().end} allDay={d().allDay} onChange={(next) => props.change({ ...d(), ...next })} />
      <Scroll style={{ maxHeight: 132 }}>
        <View role="radiogroup" accessibilityLabel={say("放进哪份日历", "Calendar")} style={{ gap: 1 }}>
          <Each of={calendars().filter((c) => c.writable)} key={(c) => c.id}>
            {(c) => {
              const on = () => d().calendar === c().id;
              return (
                <View role="radio" accessibilityLabel={c().title} accessibilityState={{ checked: on() }} onPress={() => props.change({ ...d(), calendar: c().id })} hoverStyle={{ backgroundColor: page().selected }} style={{ height: 26, paddingHorizontal: 8, gap: 8, borderRadius: 7, flexDirection: "row", alignItems: "center" }}>
                  <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: tint(c()) }} />
                  <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, fontWeight: on() ? 600 : 400, color: page().text }}>{c().title}</Text>
                  <If when={on()}><Text style={{ fontSize: 12, fontWeight: 700, color: accent() }}>✓</Text></If>
                </View>
              );
            }}
          </Each>
        </View>
      </Scroll>
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
        <Act title={say("不加了", "Cancel")} onPress={props.close} />
        <Act strong title={say("加进日历", "Add")} onPress={add} />
      </View>
    </View>
  );
}

function Details(props: { at: { id: string; start: number }; close: () => void }) {
  const found = () => events().find((e) => e.id === props.at.id && e.start === props.at.start);
  /** 正在改的时间；`null` 是没在改。 */
  const next = signal<{ start: number; end: number; allDay: boolean } | null>(null);
  const sure = signal(false);
  // 在别处删掉、改掉了，卡片也跟着收起
  effect(() => { if (!found()) untracked(() => props.close()); });
  const save = () => perform(async () => {
    await send({ move: props.at.id, at: props.at.start, ...next()! });
    props.close();
  });
  const drop = () => perform(async () => {
    await send({ remove: props.at.id, at: props.at.start });
    props.close();
  });
  const when = (e: Event) => {
    const last = e.allDay ? Math.max(e.start, e.end - 1) : e.end;
    if (startOf(e.start) === startOf(last)) return `${longDay(e.start)}  ${span(e)}`;
    return e.allDay ? `${longDay(e.start)} – ${longDay(last)}` : `${longDay(e.start)} ${clock(e.start)} – ${longDay(e.end)} ${clock(e.end)}`;
  };
  return (
    <If when={found()}>
      {(e) => (
        <Scroll>
          <View style={{ padding: 16, gap: 12 }}>
            <View style={{ gap: 5 }}>
              <Text style={{ userSelect: "text", fontSize: 17, lineHeight: 23, fontWeight: 600, numberOfLines: 5, color: page().text }}>{e().title || say("没有名字", "Untitled")}</Text>
              <Text style={{ fontSize: 13, lineHeight: 18, color: page().text }}>{when(e())}</Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
                <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: tint(e()) }} />
                <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{[e().calendar, e().repeats ? say("会重复", "repeats") : "", e().writable ? "" : say("只能看", "read only")].filter(Boolean).join(say("，", ", "))}</Text>
              </View>
            </View>
            <If when={e().link}>{(link) => <View style={{ flexDirection: "row" }}><Act strong title={say("加入会议", "Join meeting")} symbol="video" onPress={() => perform(() => open(link()))} /></View>}</If>
            <If when={e().place && !e().place.startsWith("http")}><View style={{ flexDirection: "row", gap: 7 }}><Symbol name="mappin.and.ellipse" size={12} /><Text style={{ flex: 1, userSelect: "text", fontSize: 13, lineHeight: 18, color: page().text }}>{e().place}</Text></View></If>
            <If when={e().notes}>{(notes) => <Text style={{ userSelect: "text", fontSize: 12, lineHeight: 18, numberOfLines: 8, color: page().sub }}>{notes()}</Text>}</If>
            <If when={next()}>
              {(time) => (
                <View style={{ paddingTop: 12, gap: 12, borderTopWidth: 1, borderColor: page().shore }}>
                  <Times start={time().start} end={time().end} allDay={time().allDay} onChange={next.set} />
                  <If when={e().repeats}><Text style={{ fontSize: 12, color: page().sub }}>{say("只改这一次", "Only this one changes")}</Text></If>
                </View>
              )}
            </If>
            <If when={sure()}><Text style={{ fontSize: 13, lineHeight: 18, color: page().text }}>{e().repeats ? say("删掉这一次？其他几次还在", "Delete this one? The others stay") : say("删掉以后找不回来", "This can’t be undone")}</Text></If>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              <If when={next()} else={
                <If when={sure()} else={
                  <>
                    <If when={e().writable}><Act title={say("改时间", "Change time")} onPress={() => next.set({ start: e().start, end: e().end, allDay: e().allDay })} /></If>
                    <Act title={say("在日历里看", "Show in Calendar")} onPress={() => perform(() => send({ show: e().id }))} />
                    <If when={e().writable}><Act bare title={say("删除", "Delete")} symbol="trash" onPress={() => sure.set(true)} /></If>
                  </>
                }>
                  <Act strong title={say("删掉", "Delete")} onPress={drop} />
                  <Act title={say("留着", "Keep")} onPress={() => sure.set(false)} />
                </If>
              }>
                <Act strong title={say("改好了", "Save")} onPress={save} />
                <Act title={say("不改了", "Cancel")} onPress={() => next.set(null)} />
              </If>
            </View>
          </View>
        </Scroll>
      )}
    </If>
  );
}
