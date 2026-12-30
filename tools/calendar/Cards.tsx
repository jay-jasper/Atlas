// 点在哪就在哪旁边打开的小卡片：看一个日程、改它、写一个新的，重复的问改哪几次。
import { accent, Act, Choices, fade, look, page, perform, say, Symbol } from "atlas-sdk";
import { effect, type JSX, Scroll, signal, Text, untracked, View } from "nsh";
import { Input, TimeField } from "nsh/base";
import { longDay, OFTEN, oftenName, tint, whenText } from "./bits";
import { atMinute, endAt, plusDays } from "./grid";
import { add, agenda, calendars, clock, edit, type Event, type Fields, open, remove, showInCalendar, startOf, tickOff } from "./live";
import { type Often, settle, type Slot } from "./said";

export const CARD = 308;
/** 正在写的新日程。`words` 是用户打的原话，时间从里面认；`base` 是没说清时用的。 */
export interface Draft { words: string; base: Slot; /** 照原话写，不认时间。 */ literal: boolean; calendar: string; place: string; notes: string }
export const meant = (d: Draft) => (d.literal ? { ...d.base, title: d.words.trim(), found: false } : settle(d.words, d.base));
/** 重复的日程，等用户说改哪几次。`set` 是 `null` 就是要删。 */
export interface Asked { event: Event; set: Partial<Fields> | null }
/** `x`、`y` 是点在哪。 */
export type Card = { x: number; y: number } & ({ event: { id: string; start: number }; /** 一打开就问删不删。 */ drop?: boolean } | { draft: Draft } | { ask: Asked });

const field = () => ({ paddingHorizontal: 8, borderRadius: 8, fontSize: 13, color: page().text, placeholderColor: page().sub, backgroundColor: page().selected }) as const;
const fromText = (value: string) => { const [h, m] = value.split(":").map(Number) as [number, number]; return h * 60 + m; };

export function Pop(props: { card: Card; size: { width: number; height: number }; close: () => void; change: (draft: Draft) => void }) {
  const height = signal(260);
  const left = () => { const { x } = props.card; return x + 14 + CARD < props.size.width - 10 ? x + 14 : Math.max(10, x - 14 - CARD); };
  const top = () => Math.max(10, Math.min(props.card.y - 40, props.size.height - height() - 14));
  const { card } = props;
  return (
    <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }}>
      <View role="button" accessibilityLabel={say("关掉", "Close")} onPress={props.close} style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }} />
      <View role="dialog" class={look().font} onPress={() => {}} onLayout={({ bounds }) => height.set(bounds.size.height)} style={{ position: "absolute", left: left(), top: top(), width: CARD, maxHeight: props.size.height - 20, borderRadius: 14, overflow: "hidden", backgroundColor: page().water, boxShadow: `0 0 0 1px ${fade(page().text, 0.1)}, 0 14px 40px rgba(0, 0, 0, 0.28)` }}>
        <If when={"draft" in card}><Compose draft={(props.card as { draft: Draft }).draft} change={props.change} close={props.close} /></If>
        <If when={"event" in card}><Details at={(card as { event: { id: string; start: number } }).event} drop={(card as { drop?: boolean }).drop} close={props.close} /></If>
        <If when={"ask" in card}><View style={{ padding: 16 }}><Which {...(card as { ask: Asked }).ask} done={props.close} cancel={props.close} /></View></If>
      </View>
    </View>
  );
}

/** 哪天、几点到几点。 */
function Times(props: { start: number; end: number; allDay: boolean; onChange: (next: { start: number; end: number; allDay: boolean }) => void }) {
  const now = () => ({ start: props.start, end: props.end, allDay: props.allDay });
  const shift = (days: number) => props.onChange({ ...now(), start: plusDays(props.start, days), end: plusDays(props.end, days) });
  const box = { height: 30, paddingHorizontal: 8, borderRadius: 8, flexDirection: "row", alignItems: "center", backgroundColor: page().selected } as const;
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
          <TimeField accessibilityLabel={say("开始", "Starts")} value={clock(props.start)} onChange={({ value }) => { const start = atMinute(props.start, fromText(value)); props.onChange({ start, end: start + props.end - props.start, allDay: false }); }} style={box} segmentClass="px-0.5 rounded focus:bg-[#8883]" segmentStyle={part} separatorStyle={part} />
          <Text style={{ fontSize: 13, color: page().sub }}>–</Text>
          <TimeField accessibilityLabel={say("结束", "Ends")} value={clock(props.end)} onChange={({ value }) => props.onChange({ ...now(), end: endAt(props.start, props.end, fromText(value)) })} style={box} segmentClass="px-0.5 rounded focus:bg-[#8883]" segmentStyle={part} separatorStyle={part} />
        </If>
        <View style={{ flex: 1 }} />
        <Act title={say("全天", "All day")} on={props.allDay} onPress={() => props.onChange(props.allDay ? { start: atMinute(props.start, 540), end: atMinute(props.start, 600), allDay: false } : { start: startOf(props.start), end: startOf(props.start), allDay: true })} />
      </View>
    </View>
  );
}

/** 时间、重复、日历、地点、备注。标题在外面，新建和修改不一样。 */
function Rest(props: { value: Omit<Fields, "title">; /** 备注太长，这里改会丢掉后面的。 */ cut?: boolean; custom?: boolean; change: (next: Partial<Omit<Fields, "title">>) => void }) {
  const v = () => props.value;
  const Row = (row: { label: string; children?: JSX.Element }) => <View style={{ minHeight: 24, flexDirection: "row", alignItems: "center", gap: 8 }}><Text style={{ flex: 1, fontSize: 13, color: page().sub }}>{row.label}</Text>{row.children}</View>;
  return (
    <>
      <Times start={v().start} end={v().end} allDay={v().allDay} onChange={props.change} />
      <View style={{ gap: 6 }}>
        <Row label={say("重复", "Repeat")}><Choices<Often> label={say("重复", "Repeat")} value={v().repeat} options={[...OFTEN, ...(props.custom ? ["other" as const] : [])].map((value) => ({ value, title: oftenName(value) }))} onChange={(repeat) => props.change({ repeat })} /></Row>
        <Row label={say("日历", "Calendar")}>
          <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: tint(calendars().find((c) => c.id === v().calendar) ?? { color: "" }) }} />
          <Choices label={say("放进哪份日历", "Calendar")} value={v().calendar} options={calendars().filter((c) => c.writable).map((c) => ({ value: c.id, title: c.title }))} onChange={(calendar) => props.change({ calendar })} />
        </Row>
      </View>
      <Input autoCorrect={false} accessibilityLabel={say("地点", "Location")} placeholder={say("地点，或会议链接", "Location or meeting link")} value={v().place} onChange={({ value }) => props.change({ place: value })} style={{ ...field(), height: 30 }} />
      <If when={!props.cut} else={<Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{say("备注很长，要改它去“日历”里", "The notes are long. Edit them in Calendar")}</Text>}>
        <Input multiline accessibilityLabel={say("备注", "Notes")} placeholder={say("备注", "Notes")} value={v().notes} onChange={({ value }) => props.change({ notes: value })} style={{ ...field(), height: 62, paddingVertical: 7 }} />
      </If>
    </>
  );
}

const why = (error: unknown) => (error instanceof Error && error.message ? error.message : say("没写进去，再试一次", "That didn’t go through. Try again"));
/** 出错写在卡片里，不是弹一条就没了。 */
const Wrong = (props: { text: string }) => <If when={props.text}>{(text) => <View role="alert" style={{ padding: 10, gap: 8, borderRadius: 9, flexDirection: "row", backgroundColor: page().selected }}><Symbol name="exclamationmark.triangle.fill" size={12} color={accent()} /><Text style={{ flex: 1, fontSize: 12, lineHeight: 17, color: page().text }}>{text()}</Text></View>}</If>;

function Compose(props: { draft: Draft; change: (draft: Draft) => void; close: () => void }) {
  const d = () => props.draft;
  const e = () => meant(d());
  /** 没写进去的原因。写好的字留着，改一下还能再试。 */
  const wrong = signal("");
  const put = async () => {
    const { found: _, ...one } = e();
    wrong.set("");
    try {
      await add({ ...one, title: one.title || say("新日程", "New event"), calendar: d().calendar, place: d().place.trim(), notes: d().notes });
      props.close();
    } catch (error) { wrong.set(why(error)); }
  };
  const change = ({ calendar, place, notes, ...time }: Partial<Omit<Fields, "title">>) => {
    const rest = { calendar: calendar ?? d().calendar, place: place ?? d().place, notes: notes ?? d().notes };
    // 亲手改了时间，就把认出来的几个字收走，免得又变回去
    if (Object.keys(time).length) { const { title, start, end, allDay, repeat } = e(); props.change({ ...d(), ...rest, words: title, base: { start, end, allDay, repeat, ...time } }); }
    else props.change({ ...d(), ...rest });
  };
  return (
    <Scroll>
      <View style={{ padding: 16, gap: 12 }}>
        <View style={{ gap: 3 }}>
          <Input autoFocus autoCorrect={false} accessibilityLabel={say("写一句", "Describe it")} placeholder={say("例如 明天下午三点 评审", "Such as review tomorrow 3pm")} value={d().words} onChange={({ value }) => props.change({ ...d(), words: value })} onSubmit={() => void put()} style={{ height: 32, fontSize: 17, fontWeight: 600, color: page().text, placeholderColor: page().sub, outlineWidth: 0 }} />
          <If when={e().found}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text style={{ flex: 1, fontSize: 12, lineHeight: 16, numberOfLines: 2, color: accent() }}>{e().title ? say(`时间认出来了，记成“${e().title}”`, `Got the time. It’ll be called “${e().title}”`) : say("时间认出来了，还差要做什么", "Got the time. Now add what it is")}</Text>
              <Act title={say("照原话写", "Keep my words")} onPress={() => props.change({ ...d(), literal: true })} />
            </View>
          </If>
        </View>
        <Rest value={{ ...e(), calendar: d().calendar, place: d().place, notes: d().notes }} change={change} />
        <Wrong text={wrong()} />
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
          <Act title={say("不加了", "Cancel")} onPress={props.close} />
          <Act strong title={say("加进日历", "Add")} onPress={put} />
        </View>
      </View>
    </Scroll>
  );
}

/** 重复的日程，问改哪几次、删哪几次。 */
function Which(props: Asked & { done: () => void; cancel: () => void }) {
  const { event, set } = props;
  /** 换日历、换重复方式，没法只对一次做。 */
  const whole = set !== null && (set.calendar !== undefined || set.repeat !== undefined);
  const wrong = signal("");
  const go = async (rest: boolean) => { wrong.set(""); try { await (set ? edit(event, set, rest) : remove(event, rest)); props.done(); } catch (error) { wrong.set(why(error)); } };
  return (
    <View style={{ gap: 12 }}>
      <View style={{ gap: 4 }}>
        <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: 600, numberOfLines: 2, color: page().text }}>{set ? say(`“${event.title}”会重复，改哪几次？`, `“${event.title}” repeats. Which ones?`) : say(`“${event.title}”会重复，删哪几次？`, `“${event.title}” repeats. Delete which?`)}</Text>
        <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{whole ? say("日历和重复方式要从这次起一起改。以前的不动", "Calendar and repeat change from this one on. Earlier ones stay") : say("“以后都”是从这次起的每一次，以前的不动", "“All later” starts with this one. Earlier ones stay")}</Text>
      </View>
      <View style={{ gap: 8 }}>
        <If when={!whole}><Act title={set ? say("只改这一次", "Only this one") : say("只删这一次", "Delete only this one")} onPress={() => go(false)} /></If>
        <Act title={set ? say("以后都改", "This and all later") : say("以后都删", "Delete this and all later")} onPress={() => go(true)} />
        <Act title={say("算了", "Cancel")} onPress={props.cancel} />
      </View>
      <Wrong text={wrong()} />
    </View>
  );
}

const fieldsOf = (e: Event): Fields => ({ title: e.title, place: e.place, notes: e.notes, calendar: e.calendarId, start: e.start, end: e.end, allDay: e.allDay, repeat: e.repeat });
/** 只交改过的，没碰的一概不动。时间三样算一样。 */
export function changed(e: Event, next: Fields): Partial<Fields> {
  const old = fieldsOf(e);
  const set: Partial<Fields> = {};
  for (const key of ["title", "place", "notes", "calendar", "repeat"] as const) if (next[key] !== old[key]) (set as Record<string, string>)[key] = next[key];
  return next.start !== old.start || next.end !== old.end || next.allDay !== old.allDay ? { ...set, start: next.start, end: next.end, allDay: next.allDay } : set;
}

export function Details(props: { at: { id: string; start: number }; drop?: boolean; close: () => void }) {
  const found = () => agenda().find((e) => e.id === props.at.id && e.start === props.at.start);
  /** 正在改的；`null` 是没在改。 */
  const next = signal<Fields | null>(null);
  const now = untracked(() => (props.drop ? found() : undefined));
  const asking = signal<Asked | null>(now?.repeats ? { event: now, set: null } : null);
  const sure = signal(Boolean(now?.guests && !now.repeats));
  const wrong = signal("");
  // 在别处删掉、改掉了，卡片也跟着收起
  effect(() => { if (!found()) untracked(() => props.close()); });
  const save = async (e: Event) => {
    const set = changed(e, next()!);
    wrong.set("");
    if (!Object.keys(set).length) return next.set(null);
    if (e.repeats) return asking.set({ event: e, set });
    try { await edit(e, set); props.close(); } catch (error) { wrong.set(why(error)); }
  };
  const drop = (e: Event) => perform(async () => {
    if (e.repeats) return asking.set({ event: e, set: null });
    // 能撤销就不用问；参加人撤销带不回来，才问一句
    if (e.guests && !sure()) return sure.set(true);
    await remove(e);
    props.close();
  });
  return (
    <If when={found()}>
      {(e) => (
        <If when={e().done === undefined} else={<Chore event={e()} close={props.close} />}>
        <If when={!asking()} else={<View style={{ padding: 16 }}><Which {...asking()!} done={props.close} cancel={() => asking.set(null)} /></View>}>
          <Scroll>
            <If when={next()} else={
              <View style={{ padding: 16, gap: 12 }}>
                <View style={{ gap: 5 }}>
                  <Text style={{ userSelect: "text", fontSize: 17, lineHeight: 23, fontWeight: 600, numberOfLines: 5, color: page().text }}>{e().title || say("没有名字", "Untitled")}</Text>
                  <Text style={{ fontSize: 13, lineHeight: 18, color: page().text }}>{whenText(e())}</Text>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
                    <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: tint(e()) }} />
                    <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{[e().calendar, e().guests ? say(`${e().guests} 位参加人`, `${e().guests} guests`) : "", e().writable ? "" : say("只能看", "read only")].filter(Boolean).join(say("，", ", "))}</Text>
                  </View>
                </View>
                <If when={e().link}>{(link) => <View style={{ flexDirection: "row" }}><Act strong title={say("加入会议", "Join meeting")} symbol="video" onPress={() => perform(() => open(link()))} /></View>}</If>
                <If when={e().place && !e().place.startsWith("http")}><View style={{ flexDirection: "row", gap: 7 }}><Symbol name="mappin.and.ellipse" size={12} /><Text style={{ flex: 1, userSelect: "text", fontSize: 13, lineHeight: 18, color: page().text }}>{e().place}</Text></View></If>
                <If when={e().notes}>{(notes) => <Text style={{ userSelect: "text", fontSize: 12, lineHeight: 18, numberOfLines: 8, color: page().sub }}>{notes()}</Text>}</If>
                <If when={sure()}><Text style={{ fontSize: 13, lineHeight: 18, color: page().text }}>{say("删掉以后能撤销，但参加人带不回来", "You can undo this, but the guests won’t come back")}</Text></If>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  <If when={!sure()} else={<><Act title={say("还是删掉", "Delete anyway")} onPress={() => drop(e())} /><Act title={say("留着", "Keep")} onPress={() => sure.set(false)} /></>}>
                    <If when={e().writable}><Act title={say("修改", "Edit")} onPress={() => next.set(fieldsOf(e()))} /></If>
                    <Act title={say("在日历里看", "Show in Calendar")} onPress={() => perform(() => showInCalendar(e()))} />
                    <If when={e().writable}><Act bare title={say("删除", "Delete")} symbol="trash" onPress={() => drop(e())} /></If>
                  </If>
                </View>
              </View>
            }>
              {(now) => (
                <View style={{ padding: 16, gap: 12 }}>
                  <Input autoCorrect={false} accessibilityLabel={say("标题", "Title")} placeholder={say("没有名字", "Untitled")} value={now().title} onChange={({ value }) => next.set({ ...now(), title: value })} onSubmit={() => void save(e())} style={{ ...field(), height: 34, fontSize: 15, fontWeight: 600 }} />
                  <Rest value={now()} cut={e().cut} custom={e().repeat === "other"} change={(more) => next.set({ ...now(), ...more })} />
                  <Wrong text={wrong()} />
                  <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
                    <Act title={say("不改了", "Cancel")} onPress={() => next.set(null)} />
                    <Act strong title={say("改好了", "Save")} onPress={() => save(e())} />
                  </View>
                </View>
              )}
            </If>
          </Scroll>
        </If>
        </If>
      )}
    </If>
  );
}
/** 提醒事项：看和打勾，要改去那边。 */
function Chore(props: { event: Event; close: () => void }) {
  const e = () => props.event;
  return (
    <View style={{ padding: 16, gap: 12 }}>
      <View style={{ gap: 5 }}>
        <Text style={{ userSelect: "text", fontSize: 17, lineHeight: 23, fontWeight: 600, numberOfLines: 5, color: page().text }}>{e().title || say("没有名字", "Untitled")}</Text>
        <Text style={{ fontSize: 13, lineHeight: 18, color: page().text }}>{e().late ? say(`晚了 ${e().late} 天`, `${e().late} days late`) : e().allDay ? longDay(e().start) : `${longDay(e().start)} ${clock(e().start)}`}</Text>
        <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{[say("提醒事项", "Reminders"), e().calendar].filter(Boolean).join(say("，", ", "))}</Text>
      </View>
      <If when={e().notes}>{(notes) => <Text style={{ userSelect: "text", fontSize: 12, lineHeight: 18, numberOfLines: 8, color: page().sub }}>{notes()}</Text>}</If>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <Act strong title={e().done ? say("还没做完", "Not done yet") : say("做完了", "Mark as done")} symbol={e().done ? "arrow.uturn.backward" : "checkmark"} onPress={() => perform(async () => { await tickOff(e()); props.close(); })} />
        <Act title={say("去提醒事项里改", "Edit in Reminders")} onPress={() => perform(() => open("reminders"))} />
      </View>
    </View>
  );
}
