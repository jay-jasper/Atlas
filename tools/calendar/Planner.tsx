// 大窗口：一张纸质的历。最上面一条是接下来的那场，下面日、周、月是同一张纸。按住空白拖一段就新建，点日程看它，拖着改时间，全程也能用键盘。
import { accent, Act, copyText, Desk, DeskBar, fade, Nothing, page, perform, say, SearchBox, Segments, SideItem, Symbol, toast } from "atlas-sdk";
import { cleanup, computed, createMotion, effect, type InputRef, keymap, LayoutAnimation, type Point, type PressEvent, Scroll, signal, Text, untracked, View } from "nsh";
import { Menu, type MenuItem } from "nsh/desktop";
import { saved } from "../shared/saved";
import { CalendarList, longDay, text, tint, whenText } from "./bits";
import { type Card, Details, meant, Pop } from "./Cards";
import { subject } from "./flow";
import { atMinute, minutesOf, plusDays, shift, stretch, walk, type Way, weekOf, weeksOf } from "./grid";
import { agenda, allowed, asked, calendars, china, clock, copyLink, covers, edit, type Event, events, find, first, found, join, last, monthKey, needMonth, noAccess, now, open, remove, reminders, soon, span, startOf, target, tickOff, undo, unwant, want } from "./live";
import { GUTTER, type Hands, Month, numbered, type Preview, same, SIDE, Small, Week, WEEKS, type Which } from "./Paper";
import { sample } from "./sample";

type Mode = "day" | "week" | "month";
const mode = saved<Mode>("desk", "week");
/** 日视图右边那一半：放得下才有。 */
const ASIDE = { from: 640, width: 340 };
/** 拖到边上停多久翻页，毫秒。 */
const HOLD = 700;
const [NEAR_LEFT, NEAR_RIGHT] = [SIDE + GUTTER - 12, 18];

/** `id` 是打开就去哪：`event <编号> <开始>`、`day <那天>`，或者 `new`。 */
export function Planner(props: { id?: string }) {
  cleanup(() => { unwant("desk"); find(""); });
  const today = computed(() => startOf(now()));
  const [what, ...given] = (props.id ?? "").split(" ");
  const goal = signal<{ id: string; start: number } | null>(what === "event" ? { id: given.slice(0, -1).join(" "), start: Number(given.at(-1)) } : null);
  const at = signal(untracked(() => (what === "event" || what === "day" ? startOf(Number(given.at(-1))) : today())));
  const size = signal({ width: 1120, height: 760 });
  let wrote = false;
  const card = signal<Card | null>(null);
  const drag = signal<{ event: Event; to: Preview; home: number | null } | null>(null);
  /** 正按住空白拖出来的一段。 */
  const pulled = signal<{ start: number; end: number } | null>(null);
  /** 键盘或鼠标选到的。没按过、没点过就没有。 */
  const on = signal<Which | null>(null);
  const keys = signal(false);
  /** 拖到边上了：哪一边。 */
  const edge = signal<-1 | 1 | null>(null);
  const word = signal("");
  /** 滚到几点：从搜索和菜单栏过来的，或者话里说了几点。 */
  const gaze = signal<{ to: number } | null>(goal() ? { to: minutesOf(goal()!.start) } : null);
  let finder: InputRef | undefined;
  const days = computed(() => (mode() === "day" ? [at()] : weekOf(at(), first())));
  const weeks = computed(() => weeksOf(at(), first()));
  const shown = computed(() => (mode() === "month" ? weeks().flat() : days()));
  /** 一天有多宽，窄了就少写点。 */
  const column = (left = 0) => (size().width - SIDE - left - (split() ? ASIDE.width : 0)) / (mode() === "day" ? 1 : 7);
  /** 日视图右边摆不摆详情。 */
  const split = () => mode() === "day" && size().width - SIDE >= ASIDE.from;
  /** 第一次用，还没问过系统：先看示例。 */
  const fresh = () => allowed() === false && !asked();
  effect(() => {
    const [from, to] = [shown()[0]!, plusDays(shown().at(-1)!, 1)];
    china();
    untracked(() => {
      want("desk", from, mode() === "day" ? plusDays(to, 2) : to);
      for (const day of new Set([from, at(), plusDays(to, -1)])) needMonth(day);
    });
  });
  /** 打开一场：日视图摆在右边，别的在它旁边开卡片。`drop` 是一打开就问删不删。 */
  const openCard = (e: Event, drop = false, at?: Point) => {
    const one = { id: e.id, start: e.start };
    if (split() && !drop) { on.set(one); return card.set(null); }
    const col = mode() === "month" ? (shown().findIndex((d) => covers(e, d)) % 7) + 0.5 : Math.max(0, days().findIndex((d) => covers(e, d))) + 0.5;
    card.set({ x: at?.x ?? SIDE + (mode() === "month" ? 0 : GUTTER) + column(mode() === "month" ? 0 : GUTTER) * col, y: at?.y ?? 210, event: one, drop });
  };
  // 要看的那场读到了，再打开它的卡片
  effect(() => {
    const [e, all] = [goal(), agenda()];
    const one = e && all.find((x) => x.id === e.id && x.start === e.start);
    if (one) untracked(() => { goal.set(null); openCard(one); });
  });
  effect(() => {
    const typed = word();
    const timer = setTimeout(() => find(typed), typed.trim() ? 250 : 0);
    cleanup(() => clearTimeout(timer));
  });

  const close = () => { card.set(null); drag.set(null); pulled.set(null); away(); };
  const turn = (n: number) => {
    close();
    on.set(null);
    LayoutAnimation.configureNext({ duration: 180, create: { type: "easeOut", property: "opacity" }, delete: { type: "easeOut", property: "opacity" } });
    if (mode() !== "month") return at.set(plusDays(at(), n * (mode() === "day" ? 1 : 7)));
    const d = new Date(at());
    at.set(new Date(d.getFullYear(), d.getMonth() + n, Math.min(d.getDate(), new Date(d.getFullYear(), d.getMonth() + n + 1, 0).getDate())).getTime());
  };
  const show = (next: Mode) => { close(); on.set(null); void perform(() => mode.set(next)); };
  const go = (day: number) => { close(); on.set(null); at.set(day); };
  const goTo = (e: Event) => { word.set(""); find(""); close(); at.set(startOf(e.start)); gaze.set(e.allDay ? null : { to: minutesOf(e.start) }); goal.set({ id: e.id, start: e.start }); };
  const write = (start: number, allDay: boolean, where: Point, end = allDay ? start : start + 3_600_000) => {
    if (!target()) return toast(say("没有能写的日历", "No calendar can be written to"), true);
    on.set(null);
    card.set({ ...where, draft: { words: "", literal: false, base: { start, end, allDay, repeat: "" }, calendar: target()!.id, place: "", notes: "" } });
  };
  /** 没点在格子上：今天就从下一个整点开始，别的日子从九点。 */
  const blank = () => {
    const day = shown().includes(today()) ? today() : at();
    write(day === today() ? atMinute(day, (new Date().getHours() + 1) * 60) : atMinute(day, 540), false, { x: size().width / 2, y: 110 });
  };
  /** 能撤销就不问；重复的要问删哪几次，有参加人的撤销带不回来，也问一句。 */
  const drop = (e: Event, at?: Point) => {
    if (!e.writable) return toast(e.done === undefined ? say("这份日历只能看，不能删", "This calendar is read only") : say("提醒事项要去那边删", "Delete it in Reminders"), true);
    if (e.repeats || e.guests) return openCard(e, true, at);
    void perform(() => remove(e));
  };
  const tomorrow = (e: Event, at: Point) => {
    const { start, end } = shift(e, 1, 0);
    const set = { start, end, allDay: e.allDay };
    if (e.repeats) return card.set({ ...at, ask: { event: e, set } });
    void perform(() => edit(e, set));
  };
  const popup = (rows: (Omit<Exclude<MenuItem, { type: "separator" }>, "onSelect"> & { run: () => unknown } | "-" | false)[], at: Point) =>
    void Menu.popup(rows.flatMap((row): MenuItem[] => (!row ? [] : row === "-" ? [{ type: "separator" }] : [{ label: row.label, symbol: row.symbol, shortcut: row.shortcut, onSelect: () => void perform(row.run) }])), at);

  // 拖到左右边停住，圈填满了就翻过去，手里的接着拖
  let turned = 0;
  let ticking: ReturnType<typeof setTimeout> | undefined;
  let again = () => {};
  const away = () => { clearTimeout(ticking); edge.set(null); };
  cleanup(() => clearTimeout(ticking));
  const lean = (side: -1 | 1 | 0) => {
    if (side === (edge() ?? 0)) return;
    away();
    if (!side) return;
    edge.set(side);
    // 翻一页就停，手再动一下才接着数，放着不动不会一直翻下去
    ticking = setTimeout(() => {
      turned += side;
      at.set(plusDays(at(), side * (mode() === "day" ? 1 : 7)));
      away();
      again();
    }, HOLD);
  };
  const hands: Hands = {
    get on() { return on(); },
    grab: {
      get now() { return drag()?.event ?? null; },
      get home() { return drag()?.home ?? null; },
      move: (e, days, minutes, where, how) => {
        if (!drag()) turned = 0;
        again = () => drag.set({ event: e, home: how.home ?? null, to: how.edge ? stretch(e, minutes) : shift(e, days + turned * (mode() === "day" ? 1 : 7), minutes) });
        again();
        lean(how.edge || mode() === "month" ? 0 : where.x > size().width - NEAR_RIGHT - (split() ? ASIDE.width : 0) ? 1 : where.x < NEAR_LEFT ? -1 : 0);
      },
      drop: (where) => void perform(async () => {
        away();
        const one = drag();
        if (!one) return; // 半路按了 Esc
        const { event: e, to: { start, end } } = one;
        if (start === e.start && end === e.end) return drag.set(null);
        const set = { start, end, allDay: e.allDay };
        if (e.repeats) return card.set({ ...where, ask: { event: e, set } });
        try { await edit(e, set); } finally { drag.set(null); }
      }),
      stop: () => { away(); drag.set(null); },
    },
    look: (e, press) => { if (on()) on.set({ id: e.id, start: e.start }); openCard(e, false, press.pagePosition); },
    menu: (e, where) => popup(e.done !== undefined ? [
      { label: e.done ? say("还没做完", "Not done yet") : say("做完了", "Mark as done"), symbol: "checkmark.circle", run: () => tickOff(e) },
      { label: say("去提醒事项里改", "Edit in Reminders"), symbol: "checklist", run: () => open("reminders") },
    ] : [
      Boolean(e.link) && { label: say("加入会议", "Join meeting"), symbol: "video", run: () => open(e.link!) },
      Boolean(e.link) && { label: say("复制会议链接", "Copy the meeting link"), symbol: "link", run: () => copyLink(e) },
      Boolean(e.link) && "-",
      { label: say("看它", "Show details"), symbol: "info.circle", run: () => openCard(e, false, where) },
      { label: say("复制时间", "Copy the time"), symbol: "doc.on.doc", run: async () => { await copyText(whenText({ ...e, repeat: "" })); toast(say("复制了时间", "Time copied")); } },
      e.writable && { label: say("挪到明天", "Move a day later"), symbol: "arrow.right", run: () => tomorrow(e, where) },
      e.writable && "-",
      e.writable && { label: say("删除", "Delete"), symbol: "trash", run: () => drop(e, where) },
    ], where),
    blank: (start, allDay, where) => popup([
      { label: allDay ? say("新建全天日程", "New all-day event") : say(`新建日程，${clock(start)} 开始`, `New event at ${clock(start)}`), symbol: "plus", run: () => write(start, allDay, where) },
      // 不去读剪贴板，只替用户按一下粘贴
      { label: say("把复制的一句话贴成日程", "Paste a sentence as an event"), symbol: "doc.on.clipboard", run: () => { write(start, allDay, where); setTimeout(() => Menu.perform("paste"), 120); } },
    ], where),
    add: (start, allDay, where) => write(start, allDay, where),
    pull: (range, where) => {
      if (range) { card.set(null); return pulled.set(range); }
      const one = pulled();
      pulled.set(null);
      if (one && where) write(one.start, false, where, one.end);
    },
  };
  const preview = (): Preview | null => { const c = card(); return drag()?.to ?? (pulled() ? { ...pulled()!, title: "", allDay: false } : c && "draft" in c ? meant(c.draft) : null); };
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

  // 键盘：方向键一场场走，走到头再按左右就翻页
  const step = (way: Way) => {
    const inside = agenda().filter((e) => shown().some((day) => covers(e, day)));
    const next = walk(inside, on(), way, now());
    if (!next) { if (way === "left" || way === "right") turn(way === "left" ? -1 : 1); return; }
    on.set({ id: next.id, start: next.start });
    if (card() && "event" in card()!) openCard(next);
  };
  const chosen = () => { const one = on(); return one ? agenda().find((e) => same(one, e)) : undefined; };
  // 打开就去哪：`new` 是直接写一个
  if (what === "new") effect(() => { if (allowed() && target()) untracked(() => { if (!wrote) { wrote = true; blank(); } }); });

  const here = { when: "always", scope: "window" } as const;
  const quiet = { when: "notEditing", scope: "window" } as const;
  for (const way of ["up", "down", "left", "right"] as const) keymap.bind(way, () => { if (!word().trim() && !keys() && !(card() && !("event" in card()!))) step(way); }, { ...quiet, repeat: true });
  keymap.bind("shift+/", () => keys.set(!keys()), quiet);
  keymap.bind("j", () => void perform(() => { const e = chosen(); return e?.link ? open(e.link) : join(); }), quiet);
  effect(() => {
    const e = chosen();
    if (!e || card() || keys()) return;
    keymap.bind("enter", () => openCard(e), { ...quiet, overFocused: "pointer" });
    keymap.bind("backspace", () => drop(e), quiet);
    if (e.done !== undefined) keymap.bind("space", () => void perform(() => tickOff(e)), { ...quiet, overFocused: "pointer" });
  });
  keymap.bind("mod+1", () => show("day"), here);
  keymap.bind("mod+2", () => show("week"), here);
  keymap.bind("mod+3", () => show("month"), here);
  keymap.bind("mod+t", () => go(today()), here);
  keymap.bind("mod+[", () => turn(-1), here);
  keymap.bind("mod+]", () => turn(1), here);
  keymap.bind("mod+n", () => { if (allowed()) blank(); }, here);
  keymap.bind("mod+f", () => finder?.focus(), here);
  keymap.bind("mod+z", () => void back(), { when: "notEditing", scope: "window" });
  keymap.bind("escape", () => (keys() ? keys.set(false) : card() || drag() || pulled() ? close() : on() ? on.set(null) : word.set("")), here);
  const title = () => text(mode() === "week" ? days()[3]! : at(), { year: "numeric", month: "long" });
  const note = () => (fresh() ? say("下面是示例", "This is a sample") : mode() === "month" ? "" : mode() === "day" ? longDay(at()) : `${text(days()[0]!, { month: "long", day: "numeric" })} – ${text(days()[6]!, { month: "long", day: "numeric" })}`);
  const turns = () => ({ day: [say("前一天", "Previous day"), say("后一天", "Next day")], week: [say("上一周", "Previous week"), say("下一周", "Next week")], month: [say("上个月", "Previous month"), say("下个月", "Next month")] })[mode()];

  return (
    <View style={{ flex: 1 }} onLayout={({ bounds }) => size.set(bounds.size)}>
      <Desk sideWidth={SIDE} foot={<SideItem title={say("快捷键", "Shortcuts")} symbol="keyboard" count="?" onPress={() => keys.set(true)} />} side={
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
              <Ahead open={goTo} />
              <If when={mode() !== "month"} else={<Month column={column(numbered() ? WEEKS : 0)} weeks={weeks()} month={monthKey(at())} today={today()} now={now()} preview={preview()} hands={hands} day={(day) => { at.set(day); show("day"); }} />}>
                <View style={{ flex: 1, flexDirection: "row" }}>
                  <View style={{ flex: 1 }}><Each of={[mode()]} key={(m) => m}>{() => <Week events={agenda()} column={column(GUTTER)} days={days()} today={today()} now={now()} gaze={gaze()} preview={preview()} empty={calendars().length > 0 && !agenda().some((e) => days().some((d) => covers(e, d)))} hands={hands} />}</Each></View>
                  <If when={split()}>
                    <View style={{ width: ASIDE.width, borderLeftWidth: 1, borderColor: page().shore }}>
                      <Each of={[chosen()]} key={(e) => (e ? `${e.id} ${e.start}` : "")}>{(e) => <If when={e()} else={<Days from={plusDays(at(), 1)} open={goTo} />}>{(one) => <Details at={{ id: one().id, start: one().start }} close={() => on.set(null)} />}</If>}</Each>
                    </View>
                  </If>
                </View>
              </If>
            </If>
          </If>
        </View>
      </Desk>
      <Each of={card() ? [card()!] : []} key={(c) => ("draft" in c ? "new" : "ask" in c ? `ask ${c.ask.event.id}` : `${c.event.id} ${c.event.start}`)}>
        {(c) => <Pop card={c()} size={size()} close={close} change={(draft) => card.set({ x: c().x, y: c().y, draft })} />}
      </Each>
      <If when={edge()}>
        {(side) => <View style={{ position: "absolute", top: size().height / 2 - 24, ...(side() > 0 ? { right: 12 + (split() ? ASIDE.width : 0) } : { left: SIDE + 6 }), pointerEvents: "none" }}><Turning side={side()} /></View>}
      </If>
      <If when={keys()}><Keys close={() => keys.set(false)} /></If>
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

/** 箭头外一圈慢慢填满，满了就翻页。 */
function Turning(props: { side: -1 | 1 }) {
  const fill = createMotion();
  fill.play({ duration: HOLD, keyframes: { scale: [0, 1] } });
  return (
    <View style={{ width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: page().water, boxShadow: `0 0 0 2px ${fade(accent(), 0.3)}, 0 6px 20px rgba(0, 0, 0, 0.24)` }}>
      <View style={{ position: "absolute", left: 0, top: 0, width: 48, height: 48, borderRadius: 24, backgroundColor: fade(accent(), 0.35), ...fill.style }} />
      <Symbol name={props.side > 0 ? "chevron.right" : "chevron.left"} size={17} color={page().text} />
    </View>
  );
}

/** 最上面一条：接下来是什么，还有多久，能不能直接进。 */
function Ahead(props: { open: (e: Event) => void }) {
  const one = () => subject(soon(), now(), "always");
  const more = () => soon().filter((e) => !e.allDay && e.start > now() && startOf(e.start) === startOf(now()) && !same(one()?.event, e)).length;
  const wait = (e: Event) => {
    const n = Math.ceil((e.start - now()) / 60_000);
    if (n <= 0) return say(`正在开，还剩 ${Math.max(1, Math.ceil((e.end - now()) / 60_000))} 分钟`, `On now, ${Math.max(1, Math.ceil((e.end - now()) / 60_000))} min left`);
    return n < 60 ? say(`${n} 分钟后`, `in ${n} min`) : startOf(e.start) === startOf(now()) ? say(`${Math.round(n / 30) / 2} 小时后`, `in ${Math.round(n / 30) / 2} h`) : longDay(e.start);
  };
  return (
    <If when={calendars().length}>
      <If when={one()?.event} else={<Text style={{ height: 30, paddingHorizontal: 22, fontSize: 13, lineHeight: 18, color: page().sub }}>{say("接下来一周没有日程", "Nothing in the next week")}</Text>}>
        {(e) => (
          <View style={{ height: 52, marginHorizontal: 14, marginBottom: 6, paddingLeft: 8, paddingRight: 10, gap: 10, borderRadius: 14, flexDirection: "row", alignItems: "center", backgroundColor: fade(accent(), 0.1) }}>
            <View role="button" accessibilityLabel={say(`接下来：${e().title}，${wait(e())}`, `Next: ${e().title}, ${wait(e())}`)} onPress={() => props.open(e())} hoverStyle={{ opacity: 0.7 }} style={{ flex: 1, height: 52, gap: 11, flexDirection: "row", alignItems: "center" }}>
              <View style={{ width: 4, height: 30, borderRadius: 2, backgroundColor: tint(e()) }} />
              <View style={{ flexShrink: 1, gap: 1 }}>
                <Text style={{ fontSize: 15, lineHeight: 20, fontWeight: 700, numberOfLines: 1, color: page().text }}>{e().title || say("没有名字", "Untitled")}</Text>
                <Text style={{ fontSize: 12, lineHeight: 16, numberOfLines: 1, fontVariant: ["tabular-nums"], color: page().text }}>{[span(e()), wait(e()), e().place.startsWith("http") ? "" : e().place].filter(Boolean).join(say("，", ", "))}</Text>
              </View>
            </View>
            <If when={more()}>{(n) => <Text style={{ fontSize: 12, color: page().sub }}>{say(`今天后面还有 ${n()} 场`, `${n()} more today`)}</Text>}</If>
            <If when={e().link}>{(link) => <Act strong title={say("入会", "Join")} symbol="video" onPress={() => perform(() => open(link()))} />}</If>
          </View>
        )}
      </If>
    </If>
  );
}

/** 日视图右边没选日程时：后两天有什么。 */
function Days(props: { from: number; open: (e: Event) => void }) {
  const on = (day: number) => agenda().filter((e) => covers(e, day)).sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start - b.start);
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: 12, paddingTop: 16, paddingBottom: 24, gap: 20 }}>
        <Each of={[props.from, plusDays(props.from, 1)]} key="index">
          {(day) => (
            <View style={{ gap: 2 }}>
              <Text role="header" style={{ paddingHorizontal: 10, paddingBottom: 6, fontSize: 15, fontWeight: 700, color: page().text }}>{longDay(day())}</Text>
              <If when={on(day()).length} else={<Text style={{ paddingHorizontal: 10, fontSize: 13, color: page().sub }}>{say("没有日程", "Nothing planned")}</Text>}>
                <Each of={on(day())} key={(e) => `${e.id} ${e.start}`}>
                  {(e) => (
                    <View role="button" accessibilityLabel={`${longDay(day())} ${span(e())} ${e().title}`} onPress={() => props.open(e())} hoverStyle={{ backgroundColor: page().selected }} style={{ minHeight: 40, paddingHorizontal: 10, paddingVertical: 5, gap: 10, borderRadius: 9, flexDirection: "row", alignItems: "center" }}>
                      <View style={{ width: 4, height: 28, borderRadius: 2, backgroundColor: tint(e()) }} />
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: 500, numberOfLines: 1, color: page().text }}>{e().title || say("没有名字", "Untitled")}</Text>
                        <Text style={{ fontSize: 11, lineHeight: 15, numberOfLines: 1, fontVariant: ["tabular-nums"], color: page().sub }}>{[span(e()), e().place.startsWith("http") ? "" : e().place].filter(Boolean).join(say("，", ", "))}</Text>
                      </View>
                    </View>
                  )}
                </Each>
              </If>
            </View>
          )}
        </Each>
      </View>
    </Scroll>
  );
}

/** 按 `?` 出来的：全部的键。 */
function Keys(props: { close: () => void }) {
  const label = (key: string) => keymap.label(key);
  const all: [string, string][] = [
    ["← ↑ ↓ →", say("一场场走", "Walk through events")], [say("回车", "Return"), say("看选中的", "Show the selected one")], [label("backspace"), say("删掉选中的", "Delete the selected one")], ["J", say("进会", "Join the meeting")],
    [say("空格", "Space"), say("给提醒事项打勾", "Tick off a reminder")], [label("mod+n"), say("新建日程", "New event")], [label("mod+z"), say("撤销", "Undo")], [label("mod+f"), say("搜全部日程", "Search all events")],
    [`${label("mod+1")} 2 3`, say("日、周、月", "Day, week, month")], [label("mod+t"), say("回到今天", "Back to today")], [`${label("mod+[")} ${label("mod+]")}`, say("往前、往后翻", "Previous or next")], ["?", say("打开、关掉这张表", "Show or hide this list")],
  ];
  return (
    <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, alignItems: "center", justifyContent: "center" }}>
      <View role="button" accessibilityLabel={say("关掉", "Close")} onPress={props.close} style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, backgroundColor: "rgba(0, 0, 0, 0.22)" }} />
      <View role="dialog" style={{ width: 380, padding: 20, gap: 4, borderRadius: 18, backgroundColor: page().water, boxShadow: "0 18px 50px rgba(0, 0, 0, 0.3)" }}>
        <Text role="header" style={{ paddingBottom: 8, fontSize: 17, fontWeight: 700, color: page().text }}>{say("快捷键", "Shortcuts")}</Text>
        <Each of={all} key={(k) => k[1]}>{(k) => <View style={{ height: 27, flexDirection: "row", alignItems: "center" }}><Text style={{ width: 110, fontSize: 13, fontWeight: 600, color: page().text }}>{k()[0]}</Text><Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: page().sub }}>{k()[1]}</Text></View>}</Each>
      </View>
    </View>
  );
}

/** 第一次打开：示例的一周，和为什么要读日历。没点“允许”以前系统不会弹窗。 */
function Hello(props: { days: number[]; column: number; today: number; now: number }) {
  return (
    <View style={{ flex: 1 }}>
      <View accessibilityElementsHidden style={{ flex: 1, opacity: 0.55, pointerEvents: "none" }}><Week events={sample(props.days)} column={props.column} days={props.days} today={props.today} now={props.now} gaze={{ to: 9.5 * 60 }} preview={null} /></View>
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
