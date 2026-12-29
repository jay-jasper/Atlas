// 时间轴：一条线从上往下走，过期、今天、明天、以后，圆圈就在线上，点一下打勾。写一句话，它自己落到该在的地方。
import { accent, Act, closePanel, Desk, DeskBar, fade, inkOn, look, Nothing, page, perform, say, SearchBox, Segments, Sheet, Symbol, toast, tools } from "atlas-sdk";
import { cleanup, computed, effect, type InputRef, type JSX, keymap, List, type ListRef, resource, signal, Text, untracked, View } from "nsh";
import { Input } from "nsh/base";
import { type Group, lay, type Row, type Todo } from "./plan";
import { add, byId, change, clock, last, loaded, remove, today, todos, toggle, tomorrow, undo } from "./store";
import { keyOf, plus, read, type Repeat } from "../shared/when";
import { Habits } from "./Habits";
import { dayText, lateDays, longDay, repeatName, REPEATS, repeatText, timeText, whenText } from "./words";

const [PICK, OPEN] = ["atlas.notes/pick", "atlas.notes/open"];
/** 装没装速记板，和 Atlas 这次肯不肯打开，说的话不一样。 */
async function toNotes(command: string, text: string): Promise<void> {
  if (await tools.open(command, { text })) return;
  const have = (await tools.can([command])).length > 0;
  toast(have ? say("Atlas 没有切过去。从 Atlas 里再打开一次待办，就能点了", "Atlas didn’t switch over. Open To-do from Atlas again, then try once more") : say("要先装上“速记板”并打开它", "Install and turn on Quick notes first"), true);
}
export const openNote = (t: Todo) => toNotes(OPEN, t.note!);
export const pickNote = (t: Todo) => toNotes(PICK, JSON.stringify({ id: t.id, title: t.title }));

const [TIMES, RAIL, WIDEST] = [92, 40, 860];
const soft = () => fade(page().text, look().dark ? 0.24 : 0.16);

/** 一行：左边是几点，中间是线，右边是内容。线由每一行自己画一段，接起来就是一条。 */
function Along(props: { group: Group | "start"; time?: string; strong?: boolean; node?: JSX.Element; nodeTop?: number; children?: JSX.Element }) {
  const line = () => (props.group === "today" ? { width: 3, left: RAIL / 2 - 1.5, color: accent() } : { width: 2, left: RAIL / 2 - 1, color: props.group === "done" ? fade(accent(), 0.4) : soft() });
  return (
    <View style={{ alignItems: "center" }}>
      <View style={{ width: "100%", maxWidth: WIDEST, paddingRight: 24, flexDirection: "row" }}>
        <Text style={{ width: TIMES, paddingTop: 11, textAlign: "right", fontSize: 12, lineHeight: 18, numberOfLines: 1, fontVariant: ["tabular-nums"], fontWeight: props.strong ? 600 : 400, color: props.strong ? page().text : page().sub }}>{props.time ?? ""}</Text>
        <View style={{ width: RAIL }}>
          <If when={props.group === "none"} else={<View style={{ position: "absolute", top: props.group === "start" ? (props.nodeTop ?? 0) : 0, bottom: 0, left: line().left, width: line().width, backgroundColor: line().color }} />}>
            <View style={{ position: "absolute", top: 0, bottom: 0, left: RAIL / 2 - 1, width: 0, borderLeftWidth: 2, borderStyle: "dashed", borderColor: soft() }} />
          </If>
          <View style={{ position: "absolute", top: props.nodeTop ?? 0, left: 0, right: 0, alignItems: "center" }}>{props.node}</View>
        </View>
        <View style={{ flex: 1 }}>{props.children}</View>
      </View>
    </View>
  );
}

export function Timeline(props: { id?: string; settings?: boolean }) {
  const settings = signal(props.settings === true);
  const typed = signal("");
  const word = signal("");
  const all = signal(false);
  /** 展开着哪一件。 */
  const open = signal<string | null>(props.id ?? null);
  let box: InputRef | undefined;
  let finder: InputRef | undefined;
  let list: ListRef | undefined;
  const said = computed(() => (typed().trim() ? read(typed(), new Date(clock())) : null));
  const rows = computed(() => {
    const find = word().trim().toLowerCase();
    const minute = new Date(clock()).getHours() * 60 + new Date(clock()).getMinutes();
    const found = find ? todos().filter((t) => `${t.title}\n${t.noteTitle}`.toLowerCase().includes(find)) : todos();
    const laid = lay(found, today(), tomorrow(), minute, all() || find !== "");
    return find ? laid.filter((r) => found.length > 0 && r.kind !== "free" && !(r.kind === "head" && !r.count)) : laid;
  });
  const left = computed(() => todos().filter((t) => t.done === null));
  const note = () => {
    const [now, late] = [left().filter((t) => t.day === today()).length, left().filter((t) => t.day !== null && t.day < today()).length];
    return [now ? say(`今天 ${now} 件`, `${now} today`) : say("今天没有要做的", "Nothing for today"), late ? say(`过期 ${late} 件`, `${late} late`) : ""].filter(Boolean).join(say("，", ", "));
  };
  const put = () => perform(async () => {
    const one = said();
    if (!one?.title) return;
    typed.set("");
    try {
      await add(one);
    } catch (error) {
      typed.set(typed() || `${one.title} ${one.day ?? ""}`.trim());
      throw error;
    }
  });

  // 刚做的事在下面留几秒，点一下就能撤销
  const seen = signal(untracked(last)?.n ?? 0);
  effect(() => {
    const n = last()?.n ?? 0;
    const timer = setTimeout(() => seen.set(Math.max(n, seen())), 6000);
    cleanup(() => clearTimeout(timer));
  });
  const back = () => perform(() => { seen.set(last()?.n ?? 0); return undo(); }); // 撤销以后，更前面那件不用再说一次
  // 从提醒点进来的，滚到那一件
  untracked(() => {
    const at = props.id ? rows().findIndex((r) => r.id === props.id) : -1;
    if (at > 0) setTimeout(() => list?.scrollToIndex({ index: at, viewPosition: 0.3, animated: false }), 0);
  });

  const here = { when: "always", scope: "window" } as const;
  keymap.bind("mod+n", () => box?.focus(), here);
  keymap.bind("mod+f", () => finder?.focus(), here);
  keymap.bind("mod+z", () => void back(), { when: "notEditing", scope: "window" });
  keymap.bind("escape", () => (settings() ? settings.set(false) : open() ? open.set(null) : word.set("")), here);

  return (
    <Desk>
      <DeskBar clear title={say("待办", "To-do")} note={loaded() ? note() : ""}>
        <If when={!settings()}><SearchBox handle={(node) => (finder = node)} label={say("找一件事", "Find")} width={180} value={word()} onChange={word.set} /></If>
        <Act bare symbol="gearshape" title={say("待办设置", "To-do settings")} on={settings()} onPress={() => settings.set(!settings())} />
      </DeskBar>
      <If when={!settings()} else={<Habits />}>
      <Along group="start" nodeTop={12} node={<View style={{ width: 20, height: 20, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: accent() }}><Text style={{ fontSize: 15, lineHeight: 19, fontWeight: 600, color: inkOn(accent()) }}>+</Text></View>}>
        <Input
          ref={(node) => (box = node)}
          autoCorrect={false}
          accessibilityLabel={say("记一件事", "Add a to-do")}
          placeholder={say("要做什么，例如 明天下午三点 交周报", "What to do, such as tomorrow 3pm send report")}
          value={typed()}
          onChange={({ value }) => typed.set(value)}
          onSubmit={() => void put()}
          style={{ height: 44, paddingHorizontal: 14, borderRadius: 12, fontSize: 16, color: page().text, placeholderColor: page().sub, backgroundColor: page().water }}
        />
        <Text style={{ height: 30, paddingHorizontal: 14, paddingTop: 7, fontSize: 12, lineHeight: 16, numberOfLines: 1, color: said()?.day || said()?.repeat ? accent() : page().sub }}>
          {said() ? (said()!.title ? say(`${whenText(said()!)}。按回车记下“${said()!.title}”`, `${whenText(said()!)}. Press Return to add “${said()!.title}”`) : say(`${whenText(said()!)}，还差要做的事`, `${whenText(said()!)}. Now add what to do`)) : say("写上“周五”“每天 8 点”“半小时后”，会自己排好日子", "Add “Friday”, “every day 8am” or “in 30 min” and it finds its place")}
        </Text>
      </Along>
      <If when={!loaded() || rows().length > 0} else={<Nothing symbol="magnifyingglass" title={say(`没有“${word()}”`, `No results for “${word()}”`)} />}>
        <List ref={list} each={loaded() ? rows() : []} keyExtractor={(r) => r.id} estimatedItemSize={44} style={{ flex: 1 }} footer={<Along group={todos().some((t) => t.done !== null) ? "done" : "none"}><View style={{ height: 84 }} /></Along>}>
          {(row) => <Each of={[row()]} key={(r) => `${r.kind} ${r.id}`}>{(r) => <Line row={r()} open={open()} pick={(id) => open.set(open() === id ? null : id)} all={() => all.set(true)} />}</Each>}
        </List>
      </If>
      </If>
      <If when={(last()?.n ?? 0) > seen() ? last() : undefined}>
        {(one) => (
          <View style={{ position: "absolute", left: 0, right: 0, bottom: 18, alignItems: "center" }}>
            <View style={{ maxWidth: 520, height: 44, paddingLeft: 18, paddingRight: 8, gap: 12, borderRadius: 22, flexDirection: "row", alignItems: "center", backgroundColor: page().water, boxShadow: "0 8px 28px rgba(0, 0, 0, 0.24)" }}>
              <Text accessibilityLiveRegion="polite" style={{ flexShrink: 1, fontSize: 13, numberOfLines: 1, color: page().text }}>{one().text}</Text>
              <Act title={say("撤销", "Undo")} strong onPress={back} />
            </View>
          </View>
        )}
      </If>
    </Desk>
  );
}

const GROUPS: Record<Group, () => string> = {
  late: () => say("过期了", "Late"), today: () => say("今天", "Today"), tomorrow: () => say("明天", "Tomorrow"), later: () => "", none: () => say("没定日子", "No date"), done: () => say("做完的", "Done"),
};
function Line(props: { row: Row; open: string | null; pick: (id: string) => void; all: () => void }) {
  const { kind, group } = props.row; // 编号里带着种类，同一行不会变
  if (kind === "head") {
    const head = () => props.row as Extract<Row, { kind: "head" }>;
    const big = group === "today";
    return (
      <Along group={group} nodeTop={big ? 25 : 27} node={<View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: big ? accent() : page().panel, borderWidth: big ? 0 : 2, borderColor: group === "done" ? accent() : page().sub }} />}>
        <View style={{ paddingTop: big ? 14 : 18, paddingBottom: 4, paddingHorizontal: 14, gap: 8, flexDirection: "row", alignItems: "baseline" }}>
          <Text role="header" style={{ fontSize: big ? 24 : 15, fontWeight: 700, color: page().text }}>{group === "later" ? longDay(head().day!) : GROUPS[group]()}</Text>
          <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{(group === "today" || group === "tomorrow") && head().day ? longDay(head().day!) : ""}</Text>
        </View>
      </Along>
    );
  }
  if (kind === "now") return <Along group="today" time={timeText(new Date(clock()).getHours() * 60 + new Date(clock()).getMinutes())} strong nodeTop={15} node={<View style={{ width: 11, height: 11, borderRadius: 6, backgroundColor: accent() }} />}><View style={{ height: 40, paddingHorizontal: 14, justifyContent: "center" }}><View style={{ height: 1, backgroundColor: fade(accent(), 0.5) }} /></View></Along>;
  if (kind === "free") return <Along group="today"><Text style={{ paddingHorizontal: 14, paddingTop: 6, paddingBottom: 12, fontSize: 14, color: page().sub }}>{todos().length ? say("今天没有要做的", "Nothing for today") : say("一件也没有。在上面写一句，它会落到这条线上", "Nothing yet. Type a line above and it lands on this timeline")}</Text></Along>;
  if (kind === "more") return <Along group="done"><View style={{ paddingHorizontal: 10, paddingVertical: 6, flexDirection: "row" }}><Act title={say(`看全部 ${(props.row as Extract<Row, { kind: "more" }>).count} 件`, `Show all ${(props.row as Extract<Row, { kind: "more" }>).count}`)} onPress={props.all} /></View></Along>;
  return <One todo={(props.row as Extract<Row, { kind: "todo" }>).todo} group={group} open={props.open === props.row.id} pick={() => props.pick(props.row.id)} />;
}

function One(props: { todo: Todo; group: Group; open: boolean; pick: () => void }) {
  const t = () => props.todo;
  const done = () => t().done !== null;
  const strong = () => props.group === "today" || props.group === "late";
  const time = () => (done() ? dayText(keyOf(new Date(t().done!))) : props.group === "late" ? say(`晚了 ${lateDays(t().day!)} 天`, `${lateDays(t().day!)} d late`) : t().time === null ? "" : timeText(t().time!));
  const more = () => [props.group === "late" ? whenText(t()) : repeatText(t())].filter(Boolean).join("");
  return (
    <Along
      group={props.group}
      time={time()}
      strong={strong()}
      nodeTop={6}
      node={
        <View role="checkbox" accessibilityLabel={t().title} accessibilityState={{ checked: done() }} onPress={() => void perform(() => toggle(t().id))} style={{ width: 28, height: 28, alignItems: "center", justifyContent: "center" }}>
          <View hoverStyle={{ borderColor: accent() }} style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 2, alignItems: "center", justifyContent: "center", borderColor: done() || props.group === "today" ? accent() : page().sub, backgroundColor: done() ? accent() : page().panel }}>
            <If when={done()}><Text style={{ fontSize: 11, lineHeight: 14, fontWeight: 700, color: inkOn(accent()) }}>✓</Text></If>
          </View>
        </View>
      }
    >
      <If when={!props.open} else={<Edit todo={t()} close={props.pick} />}>
        <View role="button" accessibilityLabel={say(`改“${t().title}”`, `Edit “${t().title}”`)} accessibilityState={{ expanded: false }} onPress={props.pick} hoverStyle={{ backgroundColor: page().selected }} style={{ minHeight: 40, paddingHorizontal: 14, paddingVertical: 9, gap: 3, borderRadius: 10 }}>
          <Text style={{ fontSize: 15, lineHeight: 22, numberOfLines: 3, fontWeight: props.group === "today" ? 500 : 400, color: done() ? page().sub : page().text, textDecorationLine: done() ? "line-through" : "none" }}>{t().title}</Text>
          <If when={more() || t().note}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
              <If when={more()}>{(text) => <Text style={{ flexShrink: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{text()}</Text>}</If>
              <If when={t().note}>
                <View role="link" accessibilityLabel={say(`打开笔记“${t().noteTitle}”`, `Open the note “${t().noteTitle}”`)} onPress={() => void perform(() => openNote(t()))} hoverStyle={{ opacity: 0.7 }} style={{ flexShrink: 1, flexDirection: "row", alignItems: "center", gap: 5 }}>
                  <Symbol name="note.text" size={12} color={accent()} />
                  <Text style={{ flexShrink: 1, fontSize: 12, numberOfLines: 1, color: accent() }}>{t().noteTitle || say("笔记", "Note")}</Text>
                </View>
              </If>
            </View>
          </If>
        </View>
      </If>
    </Along>
  );
}

function Edit(props: { todo: Todo; close: () => void }) {
  const t = () => props.todo;
  const { id } = props.todo;
  const title = signal(props.todo.title);
  const when = signal("");
  const wrong = signal("");
  const have = resource(() => tools.can([PICK, OPEN]));
  const rename = () => perform(async () => {
    const next = title().trim();
    if (!next) return title.set(t().title);
    if (byId(id) && next !== t().title) await change(id, { title: next });
  });
  const move = () => perform(async () => {
    if (!when().trim()) return;
    const said = read(when(), new Date(clock()));
    if (!said.day || said.title) return wrong.set(say(`没认出“${when().trim()}”是什么时候`, `Couldn’t tell when “${when().trim()}” is`));
    await change(id, { day: said.day, time: said.time, ...(said.repeat ? { repeat: said.repeat } : {}) });
    when.set("");
    wrong.set("");
  });
  cleanup(() => void rename());
  const days = () => {
    const monday = plus(today(), ((8 - new Date(clock()).getDay()) % 7) || 7);
    return [{ day: today(), name: say("今天", "Today") }, { day: tomorrow(), name: say("明天", "Tomorrow") }, ...(monday === tomorrow() ? [] : [{ day: monday, name: say("下周一", "Next Monday") }]), { day: null, name: say("不定日子", "No date") }];
  };
  const field = { height: 32, paddingHorizontal: 10, borderRadius: 8, fontSize: 14, color: page().text, placeholderColor: page().sub, backgroundColor: page().selected } as const;
  const name = (text: string) => <Text style={{ width: 44, paddingTop: 6, fontSize: 12, lineHeight: 16, color: page().sub }}>{text}</Text>;
  return (
    <Sheet style={{ marginBottom: 12, padding: 14, paddingTop: 4, gap: 12 }}>
      <Input multiline submitBehavior="submit" accessibilityLabel={say("要做的事", "What to do")} value={title()} onChange={({ value }) => title.set(value)} onBlur={() => void rename()} onSubmit={() => void rename()} style={{ minHeight: 32, paddingVertical: 5, fontSize: 15, lineHeight: 22, fontWeight: 600, color: page().text, outlineWidth: 0 }} />
      <If when={t().done === null}>
        <View style={{ flexDirection: "row", gap: 8 }}>
          {name(say("哪天", "When"))}
          <View style={{ flex: 1, gap: 8 }}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              <Each of={days()} key={(d) => d.day ?? ""}>{(d) => <Act title={d().name} on={t().day === d().day} onPress={() => perform(() => change(id, d().day ? { day: d().day } : { day: null, repeat: "" }))} />}</Each>
            </View>
            <Input autoCorrect={false} accessibilityLabel={say("什么时候", "When")} placeholder={say("或者写，例如 周五下午三点", "Or type it, such as Friday 3pm")} value={when()} onChange={({ value }) => { when.set(value); wrong.set(""); }} onSubmit={() => void move()} style={field} />
            <Text style={{ fontSize: 12, lineHeight: 16, color: page().sub }}>{wrong() || (t().time === null ? say("写上几点，到时候会提醒", "Add a time to get a reminder") : say(`${whenText(t())} 会提醒你`, `You’ll be reminded ${whenText(t())}`))}</Text>
          </View>
        </View>
        <View style={{ flexDirection: "row", gap: 8 }}>
          {name(say("重复", "Repeat"))}
          <View style={{ flex: 1, flexDirection: "row" }}><Segments label={say("多久一次", "How often")} value={t().repeat || "once"} options={REPEATS.map((r) => ({ value: r || "once", title: repeatName(r) }))} onChange={(r) => void perform(() => change(id, { repeat: r === "once" ? "" : (r as Repeat) }))} /></View>
        </View>
      </If>
      <View style={{ flexDirection: "row", gap: 8 }}>
        {name(say("笔记", "Note"))}
        <View style={{ flex: 1, flexDirection: "row", gap: 6 }}>
          <If when={t().note} else={
            <If when={have()?.includes(PICK)} else={<Text style={{ paddingTop: 6, fontSize: 12, lineHeight: 16, color: page().sub }}>{have() ? say("装上“速记板”就能关联笔记", "Install Quick notes to link a note") : ""}</Text>}>
              <Act title={say("关联一条笔记", "Link a note")} symbol="link" onPress={() => perform(() => pickNote(t()))} />
            </If>
          }>
            <Act title={(t().noteTitle || say("笔记", "Note")).slice(0, 22)} symbol="note.text" onPress={() => perform(() => openNote(t()))} />
            <Act title={say("不关联了", "Unlink")} onPress={() => perform(() => change(id, { note: null, noteTitle: "" }))} />
          </If>
        </View>
      </View>
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
        <Act title={say("删掉", "Delete")} symbol="trash" onPress={() => perform(() => remove(id))} />
        <Act title={say("好了", "Done")} strong onPress={async () => { await move(); if (!wrong()) props.close(); }} />
      </View>
    </Sheet>
  );
}
