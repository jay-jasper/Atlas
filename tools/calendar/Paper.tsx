// 历上画的：日和周是一格格的钟点，月是一格格的日子。细线、大日期，今天圈出来。怎么存、怎么问在 Planner.tsx。
import { accent, Act, fade, inkOn, look, page, perform, say, setting, Symbol } from "atlas-sdk";
import { cleanup, computed, effect, linkedSignal, PanResponder, type Point, type PressEvent, Scroll, type ScrollRef, signal, Text, untracked, View } from "nsh";
import { longDay, text, tint, weekday } from "./bits";
import { atMinute, type Block, bars, blocks, isLong, minutesOf, plusDays, sweep, under, unseen, weekNumber, weeksOf } from "./grid";
import { agenda, clock, covers, dayInfo, type Event, first, least, monthKey, span, startOf, tickOff } from "./live";

export const [HOUR, GUTTER, LANE, SIDE, WEEKS] = [52, 58, 22, 236, 24];
/** 虚线框：正在写的，或者正拖着的会落在哪。 */
export type Preview = { title: string; start: number; end: number; allDay: boolean };
/** 哪一场。重复的编号一样，要加上几点开始。 */
export type Which = { id: string; start: number };
export const same = (a: Which | null | undefined, b: Which) => a?.id === b.id && a.start === b.start;
export const numbered = () => setting("weeks") === true;
/** 拖日程：挪几天、多少分钟；`edge` 是拖下边改长短；`home` 是从第几列拖起的，翻了页那一列还要留着它，不然手里的就断了。 */
export interface Grab {
  move: (e: Event, days: number, minutes: number, at: Point, how: { edge?: boolean; home?: number }) => void;
  drop: (at: Point) => void;
  stop: () => void;
  now: Event | null;
  home: number | null;
}
/** 历上的事都交给大窗口去做。示例的那一周只看，没有这些。 */
export interface Hands {
  grab: Grab;
  /** 键盘或鼠标选到的。没选过是空的。 */
  on: Which | null;
  look: (e: Event, press: PressEvent) => void;
  menu: (e: Event, at: Point) => void;
  /** 空格子上的右键。 */
  blank: (start: number, allDay: boolean, at: Point) => void;
  add: (start: number, allDay: boolean, at: Point) => void;
  /** 按住空白拖出来的一段；`at` 有了就是松手了。 */
  pull: (range: { start: number; end: number } | null, at?: Point) => void;
}

/** 按住拖。只点一下的不算拖，仍旧打开卡片。 */
function dragging(on: { start?: (y: number) => void; move: (dx: number, dy: number, at: Point) => void; drop: (at: Point) => void; stop: () => void }) {
  let moved = false;
  const pan = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: (e) => { moved = false; on.start?.(e.locationY); },
    onPanResponderMove: (e, { dx, dy }) => {
      if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = true;
      on.move(dx, dy, { x: e.pageX, y: e.pageY });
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
export function Small(props: { at: number; today: number; shown: number[]; pick: (day: number) => void }) {
  const month = linkedSignal(() => new Date(props.at).setDate(1));
  const weeks = () => weeksOf(month(), first());
  const turn = (n: number) => { const d = new Date(month()); month.set(new Date(d.getFullYear(), d.getMonth() + n, 1).getTime()); };
  return (
    <>
      <View style={{ height: 30, paddingLeft: 8, flexDirection: "row", alignItems: "center" }}>
        <Text style={{ flex: 1, fontSize: 13, fontWeight: 600, color: page().text }}>{text(month(), { year: "numeric", month: "long" })}</Text>
        <Act bare title={say("小月历上个月", "Earlier month")} symbol="chevron.left" onPress={() => turn(-1)} />
        <Act bare title={say("小月历下个月", "Later month")} symbol="chevron.right" onPress={() => turn(1)} />
      </View>
      <View style={{ paddingLeft: numbered() ? WEEKS : 0, flexDirection: "row" }}><Each of={weeks()[0]!}>{(day) => <Text style={{ flex: 1, textAlign: "center", fontSize: 10, lineHeight: 18, color: page().sub }}>{text(day(), { weekday: "narrow" })}</Text>}</Each></View>
      <Each of={weeks()} key={(week) => week[0]!}>
        {(week) => (
          <View style={{ height: 27, borderRadius: 8, flexDirection: "row", backgroundColor: props.shown.length > 1 && props.shown[0] === week()[0] ? page().selected : "transparent" }}>
            <If when={numbered()}><Text style={{ width: WEEKS, paddingLeft: 3, fontSize: 9, lineHeight: 27, fontVariant: ["tabular-nums"], color: page().sub }}>{String(weekNumber(week()[0]!, first(), least()))}</Text></If>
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
export function Moon(props: { day: number }) {
  const info = () => dayInfo(props.day);
  return (
    <View style={{ flexDirection: "row", gap: 4, alignItems: "center" }}>
      <If when={info()?.moon}>{(moon) => <Text style={{ flexShrink: 1, fontSize: 10, lineHeight: 13, numberOfLines: 1, color: info()?.term ? accent() : page().sub }}>{info()?.term ?? moon()}</Text>}</If>
      <If when={info()?.off !== undefined}><Text accessibilityLabel={info()?.off ? say("放假", "Day off") : say("调休上班", "Work day")} style={{ fontSize: 10, lineHeight: 13, fontWeight: 700, color: info()?.off ? accent() : page().text }}>{info()?.off ? "休" : "班"}</Text></If>
    </View>
  );
}
export function Figure(props: { day: number; today: boolean; size: number; faint?: boolean }) {
  return (
    <View style={{ minWidth: props.size * 1.6, height: props.size * 1.6, borderRadius: props.size, alignItems: "center", justifyContent: "center", backgroundColor: props.today ? accent() : "transparent" }}>
      <Text style={{ fontSize: props.size, fontVariant: ["tabular-nums"], fontWeight: props.today ? 700 : 400, color: props.today ? inkOn(accent()) : props.faint ? fade(page().text, 0.4) : page().text }}>{String(new Date(props.day).getDate())}</Text>
    </View>
  );
}
/** 提醒事项前面的圆圈，点一下打勾。 */
function Tick(props: { event: Event; size: number }) {
  const e = () => props.event;
  return (
    <View role="checkbox" accessibilityLabel={say(`提醒事项“${e().title}”`, `Reminder “${e().title}”`)} accessibilityState={{ checked: e().done === true }} onPress={() => void perform(() => tickOff(e()))} style={{ width: props.size + 6, height: props.size + 6, alignItems: "center", justifyContent: "center" }}>
      <View hoverStyle={{ backgroundColor: fade(tint(e()), e().done ? 1 : 0.3) }} style={{ width: props.size, height: props.size, borderRadius: props.size / 2, borderWidth: 1.5, borderColor: tint(e()), alignItems: "center", justifyContent: "center", backgroundColor: e().done ? tint(e()) : "transparent" }}>
        <If when={e().done}><Text style={{ fontSize: props.size - 5, lineHeight: props.size - 2, fontWeight: 700, color: inkOn(tint(e())) }}>✓</Text></If>
      </View>
    </View>
  );
}
const ring = (on: boolean) => (on ? `0 0 0 2px ${accent()}` : "none");
const held = (grab: Grab | undefined, e: Event) => same(grab?.now, e);
const nameOf = (e: Event) => `${e.title}${e.late ? say(`，已过期 ${e.late} 天`, `, ${e.late} d overdue`) : ""}`;
/** 一条横的：全天的，或者跨了几天的。`home` 是从第几列起。 */
function Long(props: { event: Event; days: (dx: number, dy: number) => number; home: number; /** 翻了页留下的，看不见。 */ ghost?: boolean; hands?: Hands }) {
  const e = () => props.event;
  const drag = dragging({ move: (dx, dy, at) => { if (e().writable) props.hands?.grab.move(e(), props.days(dx, dy), 0, at, { home: props.home }); }, drop: (at) => props.hands?.grab.drop(at), stop: () => props.hands?.grab.stop() });
  const chore = () => e().done !== undefined;
  return (
    <View {...drag.handlers} role="button" accessibilityLabel={`${e().title} ${span(e())}`} accessibilityState={{ selected: same(props.hands?.on, e()) }} onPress={(press) => { if (drag.clicked()) props.hands?.look(e(), press); }} onContextMenu={(menu) => props.hands?.menu(e(), menu.pagePosition)} hoverStyle={{ opacity: 0.85 }}
      style={{ opacity: props.ghost ? 0 : held(props.hands?.grab, e()) ? 0.35 : e().done ? 0.55 : 1, height: LANE - 3, marginHorizontal: 2, paddingLeft: chore() ? 1 : 7, paddingRight: 7, gap: 2, borderRadius: 5, flexDirection: "row", alignItems: "center", backgroundColor: chore() ? fade(tint(e()), 0.1) : fade(tint(e()), look().dark ? 0.42 : 0.24), boxShadow: ring(same(props.hands?.on, e())) }}>
      <If when={chore()}><Tick event={e()} size={11} /></If>
      <Text style={{ flex: 1, fontSize: 11, lineHeight: 15, fontWeight: 500, numberOfLines: 1, color: page().text, textDecorationLine: e().done ? "line-through" : "none" }}>{nameOf(e())}</Text>
    </View>
  );
}

export function Week(props: { events: Event[]; column: number; days: number[]; today: number; now: number; gaze: { to: number } | null; preview: Preview | null; /** 读到了，真的一件也没有。 */ empty?: boolean; hands?: Hands }) {
  const line = () => page().shore;
  const grab = () => props.hands?.grab;
  const long = computed(() => {
    const own = bars(props.events, props.days);
    const [now, home] = [grab()?.now, grab()?.home];
    return now && home != null && isLong(now) && !own.some((b) => same(b.item, now)) ? [...own, { item: now, from: home, to: home + 1, lane: 0 }] : own;
  });
  const cells = (day: number, index: number): Block<Event>[] => {
    const own = blocks(props.events, day);
    const [now, home] = [grab()?.now, grab()?.home];
    return now && home === index && !isLong(now) && !own.some((b) => same(b.item, now)) ? [...own, { item: now, top: minutesOf(now.start), bottom: minutesOf(now.start) + 30, lane: 0, lanes: 1 }] : own;
  };
  /** 拖着的那件原来在这一页，不是翻页留下的。 */
  const real = (e: Event) => props.events.some((x) => same(x, e)) && props.days.some((day) => covers(e, day));
  const rows = () => Math.max(1, ...long().map((b) => b.lane + 1));
  const minute = () => minutesOf(props.now);
  const has = () => props.days.includes(props.today);
  let scroll: ScrollRef | undefined;
  /** 滚到哪了、露出多高。 */
  const view = signal({ top: 0, height: 0 });
  const seen = () => [(view().top / HOUR) * 60, ((view().top + view().height) / HOUR) * 60] as const;
  const to = (y: number, animated: boolean) => { const top = Math.min(Math.max(0, 24 * HOUR + 12 - view().height), Math.max(0, y)); view.set({ ...view(), top }); scroll?.scrollTo({ y: top, animated }); };
  const share = () => 100 / props.days.length;
  const weekStart = () => plusDays(props.days[0]!, -((new Date(props.days[0]!).getDay() - (first() - 1) + 7) % 7));
  // 打开时就看得到现在；不是这几天就从早上八点看起
  effect(() => {
    const gaze = props.gaze;
    const top = untracked(() => (gaze ? Math.max(0, gaze.to / 60 - 1.5) * HOUR : has() ? Math.max(0, minute() / 60 - 2) * HOUR : 7.6 * HOUR));
    const timer = setTimeout(() => to(top, false), 0);
    cleanup(() => clearTimeout(timer));
  });
  // 键盘选到看不见的，滚过去
  effect(() => {
    const on = props.hands?.on;
    const e = on && props.events.find((x) => same(on, x));
    if (!e || isLong(e)) return;
    untracked(() => { const at = minutesOf(e.start); if (at < seen()[0] || at + 30 > seen()[1]) to((at / 60 - 1.5) * HOUR, false); });
  });
  const across = (index: number) => (dx: number) => Math.min(props.days.length - 1 - index, Math.max(-index, Math.round(dx / props.column)));
  return (
    <View style={{ flex: 1 }}>
      <View style={{ height: 62, flexDirection: "row" }}>
        <View style={{ width: GUTTER, paddingRight: 8, alignItems: "flex-end", justifyContent: "center" }}><If when={numbered()}><Text accessibilityLabel={say(`第 ${weekNumber(weekStart(), first(), least())} 周`, `Week ${weekNumber(weekStart(), first(), least())}`)} style={{ fontSize: 11, fontVariant: ["tabular-nums"], color: page().sub }}>{say(`${weekNumber(weekStart(), first(), least())} 周`, `W${weekNumber(weekStart(), first(), least())}`)}</Text></If></View>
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
              <Each of={props.days} key="index">{(day) => <View role="button" accessibilityLabel={say(`${longDay(day())}，新建全天日程`, `New all-day event, ${longDay(day())}`)} onPress={(press) => props.hands?.add(day(), true, press.pagePosition)} onContextMenu={(menu) => props.hands?.blank(day(), true, menu.pagePosition)} style={{ flex: 1, borderLeftWidth: 1, borderColor: line(), backgroundColor: props.preview?.allDay && covers(props.preview, day()) ? fade(accent(), 0.16) : "transparent" }} />}</Each>
            </View>
            <Each of={long()} key={(b) => `${b.item.id} ${b.item.start}`}>
              {(b) => <View style={{ position: "absolute", top: 4 + b().lane * LANE, left: `${b().from * share()}%`, width: `${(b().to - b().from) * share()}%` }}><Long event={b().item} days={across(b().from)} home={b().from} ghost={held(grab(), b().item) && !real(b().item)} hands={props.hands} /></View>}
            </Each>
          </View>
        </Scroll>
      </View>
      <View style={{ flex: 1 }} onLayout={({ bounds }) => view.set({ ...view(), height: bounds.size.height })}>
      <Scroll ref={scroll} onScroll={({ offset }) => view.set({ ...view(), top: offset.y })} style={{ flex: 1 }}>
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
                {(day, index) => {
                  let from = 0;
                  const pull = dragging({
                    start: (y) => (from = (y / HOUR) * 60),
                    move: (_, dy) => props.hands?.pull(sweep(day(), from, from + (dy / HOUR) * 60)),
                    drop: (at) => props.hands?.pull(null, at),
                    stop: () => props.hands?.pull(null),
                  });
                  const spot = (y: number) => atMinute(day(), Math.min(1410, Math.floor(y / (HOUR / 2)) * 30));
                  return (
                  <View
                    {...pull.handlers}
                    testID={`column ${index()}`}
                    role="button"
                    accessibilityLabel={say(`${longDay(day())}，点击空白处新建日程`, `${longDay(day())}. Click an empty spot to add an event`)}
                    onPress={(press) => { if (pull.clicked()) props.hands?.add(spot(press.position.y), false, press.pagePosition); }}
                    onContextMenu={(menu) => props.hands?.blank(spot(menu.position.y), false, menu.pagePosition)}
                    style={{ flex: 1, borderLeftWidth: 1, borderColor: line(), backgroundColor: [0, 6].includes(new Date(day()).getDay()) ? fade(page().text, 0.022) : "transparent" }}
                  >
                    <Each of={cells(day(), index())} key={(b) => `${b.item.id} ${b.item.start}`}>
                      {(b) => <Piece event={b().item} wide={props.column / b().lanes} height={((b().bottom - b().top) / 60) * HOUR} over={b().item.done === undefined && b().item.end < props.now} home={index()} ghost={held(grab(), b().item) && !real(b().item)} hands={props.hands} days={across(index())} last={b().item.end <= plusDays(day(), 1)} style={{ top: (b().top / 60) * HOUR, left: `${(b().lane / b().lanes) * 100}%`, width: `${100 / b().lanes}%` }} />}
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
                  );
                }}
              </Each>
            </View>
          </View>
        </View>
      </Scroll>
      <If when={props.empty && !props.preview}><View style={{ position: "absolute", left: GUTTER, right: 0, top: 0, bottom: 0, alignItems: "center", justifyContent: "center", pointerEvents: "none" }}><Text style={{ fontSize: 14, color: page().sub }}>{say("拖选一段时间即可新建日程", "Drag to select a time and add an event")}</Text></View></If>
      <If when={props.hands && view().height > 0}>
        <Each of={[true, false]}>
          {(up) => (
            <View style={{ position: "absolute", left: GUTTER, right: 0, ...(up() ? { top: 3 } : { bottom: 6 }), flexDirection: "row", pointerEvents: "box-none" }}>
              <Each of={props.days} key="index">
                {(day) => {
                  const out = () => unseen(blocks(props.events, day()), ...seen(), props.now);
                  const n = () => (up() ? out().above : out().below);
                  const go = () => to(up() ? (out().up / 60) * HOUR - 24 : (out().down / 60) * HOUR - view().height + 24, true);
                  return <View style={{ flex: 1, alignItems: "flex-end", paddingRight: 4, pointerEvents: "box-none" }}><If when={n()}>{(count) => <Beyond up={up()} fresh={out().fresh[up() ? 0 : 1]} n={count()} wide={props.column >= 112} go={go} />}</If></View>;
                }}
              </Each>
            </View>
          )}
        </Each>
      </If>
      </View>
    </View>
  );
}
/** 看不见的写在边上，点了滚过去。都已经过去的只留一个淡淡的数，不抢眼。 */
function Beyond(props: { up: boolean; fresh: boolean; n: number; wide: boolean; go: () => void }) {
  const label = () => (props.up ? say(`上方还有 ${props.n} 项`, `${props.n} more above`) : say(`下方还有 ${props.n} 项`, `${props.n} more below`));
  return (
    <View role="button" accessibilityLabel={label()} onPress={props.go} hoverStyle={{ backgroundColor: page().selected }} style={{ height: props.fresh ? 22 : 18, paddingHorizontal: props.fresh ? 9 : 7, gap: 4, borderRadius: 11, flexDirection: "row", alignItems: "center", backgroundColor: page().water, boxShadow: !props.fresh ? `0 0 0 1px ${fade(page().text, 0.08)}` : `0 0 0 1px ${fade(page().text, 0.1)}, 0 2px 8px rgba(0, 0, 0, 0.14)` }}>
      <Symbol name={props.up ? "chevron.up" : "chevron.down"} size={props.fresh ? 9 : 8} color={props.fresh ? accent() : page().sub} />
      <Text style={{ fontSize: props.fresh ? 11 : 10, fontWeight: props.fresh ? 600 : 400, numberOfLines: 1, color: props.fresh ? page().text : page().sub }}>{props.wide && props.fresh ? label() : say(`${props.n} 项`, String(props.n))}</Text>
    </View>
  );
}
function Piece(props: { event: Event; wide: number; height: number; over: boolean; days: (dx: number) => number; /** 结束在这一天，下边能拖。 */ last: boolean; home: number; ghost: boolean; hands?: Hands; style: { top: number; left: `${number}%`; width: `${number}%` } }) {
  const e = () => props.event;
  const chore = () => e().done !== undefined;
  const on = () => same(props.hands?.on, e());
  const minutes = (dy: number) => (dy / HOUR) * 60;
  const end = { drop: (at: Point) => props.hands?.grab.drop(at), stop: () => props.hands?.grab.stop() };
  const whole = dragging({ move: (dx, dy, at) => { if (e().writable) props.hands?.grab.move(e(), props.days(dx), Math.abs(dy) < 6 ? 0 : minutes(dy), at, { home: props.home }); }, ...end });
  const edge = dragging({ move: (_, dy, at) => props.hands?.grab.move(e(), 0, minutes(dy), at, { edge: true, home: props.home }), ...end });
  return (
    <View style={{ position: "absolute", ...props.style, height: props.height, paddingLeft: 2, paddingRight: 2, paddingBottom: 2, opacity: props.ghost ? 0 : held(props.hands?.grab, e()) ? 0.35 : props.over || e().done ? 0.62 : 1 }}>
      <View {...whole.handlers} role="button" accessibilityLabel={`${e().title} ${span(e())}`} accessibilityState={{ selected: on() }} onPress={(press) => { if (whole.clicked()) props.hands?.look(e(), press); }} onContextMenu={(menu) => props.hands?.menu(e(), menu.pagePosition)} hoverStyle={{ opacity: 0.85 }} style={{ flex: 1, borderRadius: 6, overflow: "hidden", flexDirection: "row", backgroundColor: page().water, boxShadow: ring(on()) }}>
        <If when={!chore()} else={<View style={{ paddingTop: 2, paddingLeft: 2, backgroundColor: fade(tint(e()), 0.1) }}><Tick event={e()} size={12} /></View>}><View style={{ width: 3, backgroundColor: tint(e()) }} /></If>
        <View style={{ flex: 1, paddingLeft: chore() ? 2 : 6, paddingRight: 6, paddingTop: props.height < 30 ? 2 : 4, gap: 1, backgroundColor: fade(tint(e()), chore() ? 0.1 : look().dark ? 0.3 : 0.16) }}>
          <Text style={{ fontSize: 12, lineHeight: 15, fontWeight: 600, numberOfLines: props.height < 48 ? 1 : props.height < 76 ? 2 : 3, color: page().text, textDecorationLine: e().done ? "line-through" : "none" }}>{e().title}</Text>
          <If when={props.height >= 40 && props.wide >= 48}><Text style={{ fontSize: 10, lineHeight: 13, numberOfLines: 1, fontVariant: ["tabular-nums"], color: page().text }}>{props.wide < 90 ? clock(e().start) : span(e())}</Text></If>
          <If when={props.height >= 76 && props.wide >= 90 && e().place && !e().place.startsWith("http")}><Text style={{ fontSize: 10, lineHeight: 13, numberOfLines: 1, color: page().text }}>{e().place}</Text></If>
        </View>
      </View>
      <If when={props.hands && props.last && e().writable}><View {...edge.handlers} testID={`edge ${e().id}`} style={{ position: "absolute", left: 6, right: 6, bottom: 0, height: Math.min(8, props.height / 3), cursor: "ns-resize" }} /></If>
    </View>
  );
}

export function Month(props: { column: number; weeks: number[][]; month: string; today: number; now: number; preview: Preview | null; hands: Hands; day: (day: number) => void }) {
  const height = signal(560);
  const across = (dx: number, dy: number) => Math.round(dx / props.column) + 7 * Math.round(dy / (height() / props.weeks.length));
  const fit = () => Math.max(1, Math.floor((height() / props.weeks.length - 38) / LANE));
  return (
    <View style={{ flex: 1 }}>
      <View style={{ height: 24, paddingLeft: numbered() ? WEEKS : 0, flexDirection: "row" }}><Each of={props.weeks[0]!} key="index">{(day) => <Text style={{ flex: 1, paddingLeft: 10, fontSize: 12, fontWeight: 500, color: page().sub }}>{weekday(day())}</Text>}</Each></View>
      <View style={{ flex: 1 }} onLayout={({ bounds }) => height.set(bounds.size.height)}>
        <Each of={props.weeks} key="index">
          {(week) => {
            const long = computed(() => bars(agenda(), week()));
            const cells = computed(() => week().map((day, i) => {
              const own = under(agenda(), day, i, long());
              const above = long().filter((b) => b.from <= i && i < b.to);
              return { own, above, rows: Math.max(0, ...[...own, ...above].map((x) => x.lane + 1)) };
            }));
            // 有一天放不下，这一周都让出最后一行写“还有几件”
            const room = () => (cells().some((c) => c.rows > fit()) ? fit() - 1 : fit());
            return (
              <View style={{ flex: 1, borderTopWidth: 1, borderColor: page().shore, overflow: "hidden", flexDirection: "row" }}>
                <If when={numbered()}><Text accessibilityLabel={say(`第 ${weekNumber(week()[0]!, first(), least())} 周`, `Week ${weekNumber(week()[0]!, first(), least())}`)} style={{ width: WEEKS, paddingTop: 11, textAlign: "center", fontSize: 10, lineHeight: 13, fontVariant: ["tabular-nums"], color: page().sub }}>{String(weekNumber(week()[0]!, first(), least()))}</Text></If>
                <View style={{ flex: 1 }}>
                <View style={{ flex: 1, flexDirection: "row" }}>
                  <Each of={week()} key="index">
                    {(day, i) => {
                      const cell = () => cells()[i()]!;
                      const rest = () => [...cell().own, ...cell().above].filter((x) => x.lane >= room()).length;
                      return (
                        <View role="button" accessibilityLabel={say(`${longDay(day())}，点击空白处新建日程`, `${longDay(day())}. Click to add an event`)} onPress={(press) => props.hands.add(day(), true, press.pagePosition)} onContextMenu={(menu) => props.hands.blank(day(), true, menu.pagePosition)} style={{ flex: 1, borderLeftWidth: i() ? 1 : 0, borderColor: page().shore, backgroundColor: props.preview && covers(props.preview, day()) ? fade(accent(), 0.16) : [0, 6].includes(new Date(day()).getDay()) ? fade(page().text, 0.022) : "transparent" }}>
                          <View style={{ height: 34, paddingLeft: 5, paddingRight: 6, gap: 4, flexDirection: "row", alignItems: "center" }}>
                            <View role="button" accessibilityLabel={say(`查看${longDay(day())}`, `Show ${longDay(day())}`)} onPress={() => props.day(day())} hoverStyle={{ opacity: 0.6 }}><Figure day={day()} today={day() === props.today} size={15} faint={monthKey(day()) !== props.month} /></View>
                            <Moon day={day()} />
                          </View>
                          <Each of={cell().own.filter((x) => x.lane < room())} key={(x) => `${x.item.id} ${x.item.start}`}>
                            {(x) => (
                              <Dot event={x().item} top={36 + x().lane * LANE} clock={props.column >= 100} over={x().item.done === undefined && x().item.end < props.now} days={across} hands={props.hands} />
                            )}
                          </Each>
                          <If when={rest()}>{(n) => <View role="button" accessibilityLabel={say(`还有 ${n()} 项，查看这一天`, `${n()} more, show the day`)} onPress={() => props.day(day())} hoverStyle={{ backgroundColor: page().selected }} style={{ position: "absolute", left: 2, right: 2, top: 36 + room() * LANE, height: LANE - 3, paddingHorizontal: 7, borderRadius: 5, justifyContent: "center" }}><Text style={{ fontSize: 11, lineHeight: 15, numberOfLines: 1, color: page().sub }}>{say(`还有 ${n()} 项`, `${n()} more`)}</Text></View>}</If>
                        </View>
                      );
                    }}
                  </Each>
                </View>
                <Each of={long().filter((b) => b.lane < room())} key={(b) => `${b.item.id} ${b.item.start}`}>
                  {(b) => <View style={{ position: "absolute", top: 36 + b().lane * LANE, left: `${(b().from / 7) * 100}%`, width: `${((b().to - b().from) / 7) * 100}%` }}><Long event={b().item} days={across} home={b().from} hands={props.hands} /></View>}
                </Each>
                </View>
              </View>
            );
          }}
        </Each>
      </View>
    </View>
  );
}
/** 月视图里有钟点的一件。 */
function Dot(props: { event: Event; top: number; clock: boolean; over: boolean; days: (dx: number, dy: number) => number; hands: Hands }) {
  const e = () => props.event;
  const drag = dragging({ move: (dx, dy, at) => { if (e().writable) props.hands.grab.move(e(), props.days(dx, dy), 0, at, {}); }, drop: (at) => props.hands.grab.drop(at), stop: () => props.hands.grab.stop() });
  return (
    <View {...drag.handlers} role="button" accessibilityLabel={`${e().title} ${span(e())}`} accessibilityState={{ selected: same(props.hands.on, e()) }} onPress={(press) => { if (drag.clicked()) props.hands.look(e(), press); }} onContextMenu={(menu) => props.hands.menu(e(), menu.pagePosition)} hoverStyle={{ backgroundColor: page().selected }} style={{ position: "absolute", left: 2, right: 2, top: props.top, height: LANE - 3, paddingLeft: e().done === undefined ? 5 : 1, paddingRight: 5, gap: e().done === undefined ? 5 : 2, borderRadius: 5, flexDirection: "row", alignItems: "center", opacity: held(props.hands.grab, e()) ? 0.35 : props.over || e().done ? 0.62 : 1, boxShadow: ring(same(props.hands.on, e())) }}>
      <If when={e().done === undefined} else={<Tick event={e()} size={11} />}><View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: tint(e()) }} /></If>
      <Text style={{ flex: 1, fontSize: 11, lineHeight: 15, numberOfLines: 1, color: page().text, textDecorationLine: e().done ? "line-through" : "none" }}>{e().title}</Text>
      <If when={props.clock}><Text style={{ fontSize: 10, lineHeight: 15, fontVariant: ["tabular-nums"], color: page().sub }}>{clock(e().start)}</Text></If>
    </View>
  );
}
