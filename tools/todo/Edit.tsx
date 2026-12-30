// 点开一件事：先只有标题、什么时候、备注。别的是下面一排小字，点哪样展开哪样，一次只开一样，时间轴不会被挤没。
import { accent, Act, fade, inkOn, page, perform, say, Segments, Sheet, Symbol, toast, tools } from "atlas-sdk";
import { cleanup, type InputRef, signal, Text, untracked, View } from "nsh";
import { Input } from "nsh/base";
import { able, CALENDAR, LENGTHS, OPEN, PICK, putInNew, toCalendar } from "./deeds";
import { openSource } from "./inbox";
import { delays, momentOf, type Small, smallOf, smallText, type Todo, understand } from "./plan";
import { fromText, kindOf } from "./source";
import { byId, change, clock, later, lists, remove, today, tomorrow } from "./store";
import { plus, type Repeat } from "../shared/when";
import { lengthText, repeatName, REPEATS, repeatText, timeText, whenText } from "./words";

export const SOURCES = { file: "doc", link: "link", app: "app", "": "" };
/** 装没装速记板，和 Atlas 这次肯不肯打开，说的话不一样。 */
async function toNotes(command: string, text: string): Promise<void> {
  if (await tools.open(command, { text })) return;
  const have = (await tools.can([command])).length > 0;
  toast(have ? say("Atlas 没有切过去。从 Atlas 里再打开一次待办，就能点了", "Atlas didn’t switch over. Open To-do from Atlas again, then try once more") : say("要先装上“速记板”并打开它", "Install and turn on Quick notes first"), true);
}
export const openNote = (t: Todo) => toNotes(OPEN, t.note!);
export const pickNote = (t: Todo) => toNotes(PICK, JSON.stringify({ id: t.id, title: t.title }));

/** 给清单起名字。 */
export function ListName(props: { value: string; done: (name: string) => void }) {
  const name = signal(untracked(() => props.value));
  return (
    <Input
      autoFocus autoCorrect={false} accessibilityLabel={say("清单的名字", "List name")} placeholder={say("清单的名字", "List name")}
      value={name()} onChange={({ value }) => name.set(value)} onSubmit={() => props.done(name())} onBlur={() => props.done(name())}
      style={{ height: 32, paddingHorizontal: 12, borderRadius: 9, fontSize: 13, color: page().text, placeholderColor: page().sub, backgroundColor: page().selected }}
    />
  );
}

/** 提醒事项里的：只看和打勾，要改就去那边。 */
export function Remote(props: { todo: Todo; close: () => void }) {
  return (
    <Sheet style={{ marginBottom: 12, padding: 14, gap: 10 }}>
      <Text style={{ fontSize: 15, lineHeight: 22, fontWeight: 600, color: page().text }}>{props.todo.title}</Text>
      <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{[whenText(props.todo), props.todo.list].filter(Boolean).join(say("，", ", "))}</Text>
      <If when={props.todo.memo}>{(memo) => <Text style={{ fontSize: 13, lineHeight: 19, color: page().text }}>{memo()}</Text>}</If>
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
        <Act title={say("去提醒事项里改", "Edit in Reminders")} onPress={() => perform(() => openSource(props.todo))} />
        <Act title={say("好了", "Done")} strong onPress={props.close} />
      </View>
    </Sheet>
  );
}

function Steps(props: { all: Small[]; change: (all: Small[]) => void }) {
  const typed = signal("");
  const put = () => {
    // 贴进来好几行，就是好几步
    const more = typed().split("\n").map((line) => line.replace(/^\s*(?:[-*•]|\d+[.、)])\s*/, "").trim()).filter(Boolean);
    typed.set("");
    if (more.length) props.change([...props.all, ...more.map((title) => ({ title, done: false }))]);
  };
  return (
    <View style={{ gap: 2 }}>
      <Each of={props.all} key="index">
        {(one, i) => (
          <View style={{ minHeight: 30, flexDirection: "row", alignItems: "center", gap: 6 }}>
            <View role="checkbox" accessibilityLabel={one().title} accessibilityState={{ checked: one().done }} onPress={() => props.change(props.all.map((s, n) => (n === i() ? { ...s, done: !s.done } : s)))} style={{ width: 26, height: 26, alignItems: "center", justifyContent: "center" }}>
              <View style={{ width: 16, height: 16, borderRadius: 5, borderWidth: 1.5, alignItems: "center", justifyContent: "center", borderColor: one().done ? accent() : page().sub, backgroundColor: one().done ? accent() : "transparent" }}><If when={one().done}><Text style={{ fontSize: 10, lineHeight: 12, fontWeight: 700, color: inkOn(accent()) }}>✓</Text></If></View>
            </View>
            <Text style={{ flex: 1, fontSize: 14, lineHeight: 20, color: one().done ? page().sub : page().text, textDecorationLine: one().done ? "line-through" : "none" }}>{one().title}</Text>
            <Act bare symbol="xmark" title={say(`拿掉“${one().title}”`, `Remove “${one().title}”`)} onPress={() => props.change(props.all.filter((_, n) => n !== i()))} />
          </View>
        )}
      </Each>
      <Input multiline submitBehavior="submit" accessibilityLabel={say("加一个小步骤", "Add a step")} placeholder={say("加一个小步骤，能一次贴好几行", "Add a step, or paste several lines")} value={typed()} onChange={({ value }) => typed.set(value)} onSubmit={put} onBlur={put} style={{ minHeight: 32, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, fontSize: 14, lineHeight: 20, color: page().text, placeholderColor: page().sub, backgroundColor: page().selected }} />
    </View>
  );
}

type Part = "when" | "steps" | "repeat" | "length" | "list";
/** `dates` 是一打开就要写什么时候。 */
export function Edit(props: { todo: Todo; dates?: boolean; close: () => void }) {
  const t = () => props.todo;
  const { id } = props.todo;
  const title = signal(props.todo.title);
  const when = signal("");
  const wrong = signal("");
  const memo = signal(props.todo.memo);
  /** 正在写新清单的名字。 */
  const naming = signal(false);
  // 有小步骤的，步骤就是内容，直接摆出来
  const part = signal<Part | null>(untracked(() => (props.dates ? "when" : props.todo.steps ? "steps" : null)));
  const show = (next: Part) => { naming.set(false); part.set(part() === next ? null : next); };
  let box: InputRef | undefined;
  if (untracked(() => props.dates)) setTimeout(() => box?.focus(), 0);
  const rename = () => perform(async () => {
    const next = title().trim();
    if (!next) return title.set(t().title);
    if (byId(id) && next !== t().title) await change(id, { title: next });
  });
  const reschedule = () => perform(async () => {
    if (!when().trim()) return;
    const said = understand(when(), new Date(clock()));
    if (!said.day || said.title) return wrong.set(say(`没认出“${when().trim()}”是什么时候`, `Couldn’t tell when “${when().trim()}” is`));
    await change(id, { day: said.day, time: said.time, ...(said.repeat ? { repeat: said.repeat } : {}), ...(said.minutes ? { minutes: said.minutes } : {}) });
    when.set("");
    wrong.set("");
  });
  const jot = () => perform(async () => { if (byId(id) && memo().trim() !== t().memo) await change(id, { memo: memo().trim() }); });
  cleanup(() => void rename().then(jot));
  const came = () => t().done === null && t().day !== null && t().time !== null && (t().told === `${t().day} ${t().time}` || momentOf(t().day!, t().time!) <= clock());
  const newList = (name: string) => { naming.set(false); if (name.trim()) void perform(() => putInNew(id, name.trim())); };
  const days = () => {
    const monday = plus(today(), ((8 - new Date(clock()).getDay()) % 7) || 7);
    return [{ day: today(), name: say("今天", "Today") }, { day: tomorrow(), name: say("明天", "Tomorrow") }, ...(monday === tomorrow() ? [] : [{ day: monday, name: say("下周一", "Next Monday") }]), { day: null, name: say("不定日子", "No date") }];
  };
  const steps = () => smallOf(t());
  const plain = { fontSize: 14, color: page().text, placeholderColor: page().sub } as const;
  /** 下面那一排：填了的写内容，没填的写名字。 */
  const chips = (): { part: Part; title: string; symbol: string; full: boolean }[] => [
    { part: "steps", title: steps().length ? say(`${steps().filter((s) => s.done).length}/${steps().length} 步`, `${steps().filter((s) => s.done).length} of ${steps().length} steps`) : say("步骤", "Steps"), symbol: "checklist", full: steps().length > 0 },
    ...(t().done === null ? [{ part: "repeat" as const, title: repeatText(t()) || say("重复", "Repeat"), symbol: "repeat", full: t().repeat !== "" }] : []),
    { part: "length", title: t().minutes ? lengthText(t().minutes!) : say("多久", "Length"), symbol: "hourglass", full: t().minutes !== null },
    { part: "list", title: t().list || say("清单", "List"), symbol: "list.bullet", full: t().list !== "" },
  ];
  return (
    <Sheet style={{ marginBottom: 10, paddingHorizontal: 14, paddingTop: 6, paddingBottom: 10, gap: 6 }}>
      <Input multiline submitBehavior="submit" accessibilityLabel={say("要做的事", "What to do")} value={title()} onChange={({ value }) => title.set(value)} onBlur={() => void rename()} onSubmit={() => void rename()} style={{ minHeight: 32, paddingVertical: 5, fontSize: 15, lineHeight: 22, fontWeight: 600, color: page().text, outlineWidth: 0 }} />
      <If when={t().done === null}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
          <Act title={whenText({ ...t(), repeat: "" })} symbol="calendar" on={part() === "when"} onPress={() => show("when")} />
          <If when={came()}>
            <Each of={delays(t(), clock())} key={(d) => d.id}>
              {(d) => <Act title={d().id === "soon" ? say("10 分钟后", "In 10 min") : d().id === "tonight" ? say(`今晚 ${timeText(d().time!)}`, `Tonight ${timeText(d().time!)}`) : say(`明天 ${timeText(d().time!)}`, `Tomorrow ${timeText(d().time!)}`)} onPress={() => perform(async () => { const at = delays(t(), Date.now()).find((one) => one.id === d().id) ?? d(); props.close(); await later(id, at.day, at.time); })} />}
            </Each>
          </If>
        </View>
      </If>
      <If when={part() === "when" && t().done === null}>
        <View style={{ paddingBottom: 6, gap: 8 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            <Each of={days()} key={(d) => d.day ?? ""}>{(d) => <Act title={d().name} on={t().day === d().day} onPress={() => perform(() => change(id, d().day ? { day: d().day } : { day: null, repeat: "" }))} />}</Each>
          </View>
          <Input ref={(node) => (box = node)} autoCorrect={false} accessibilityLabel={say("什么时候", "When")} placeholder={say("或者写，例如 周五下午三点", "Or type it, such as Friday 3pm")} value={when()} onChange={({ value }) => { when.set(value); wrong.set(""); }} onSubmit={() => void reschedule()} style={{ ...plain, height: 32, paddingHorizontal: 10, borderRadius: 8, backgroundColor: page().selected }} />
          <Text style={{ fontSize: 12, lineHeight: 16, color: page().sub }}>{wrong() || (t().time === null ? say("写上几点，到时候会提醒", "Add a time to get a reminder") : say(`${whenText(t())} 会提醒你`, `You’ll be reminded ${whenText(t())}`))}</Text>
        </View>
      </If>
      <Input multiline accessibilityLabel={say("备注", "Notes")} placeholder={say("备注", "Notes")} value={memo()} onChange={({ value }) => memo.set(value)} onBlur={() => void jot()} style={{ ...plain, minHeight: 30, maxHeight: 150, paddingVertical: 5, lineHeight: 20, outlineWidth: 0 }} />
      <If when={part() === "steps"}><Steps all={steps()} change={(all) => void perform(() => change(id, { steps: smallText(all) }))} /></If>
      <If when={part() === "repeat" && t().done === null}>
        <View style={{ flexDirection: "row" }}><Segments label={say("多久一次", "How often")} value={t().repeat || "once"} options={REPEATS.map((r) => ({ value: r || "once", title: repeatName(r) }))} onChange={(r) => void perform(() => change(id, { repeat: r === "once" ? "" : (r as Repeat) }))} /></View>
      </If>
      <If when={part() === "length"}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          <Each of={LENGTHS}>{(n) => <Act title={lengthText(n())} on={t().minutes === n()} onPress={() => perform(() => change(id, { minutes: t().minutes === n() ? null : n() }))} />}</Each>
        </View>
      </If>
      <If when={part() === "list"}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          <Each of={lists()} key={(one) => one}>{(one) => <Act title={one()} on={t().list === one()} onPress={() => perform(() => change(id, { list: t().list === one() ? "" : one() }))} />}</Each>
          <If when={naming()} else={<Act title={say("新建清单", "New list")} symbol="plus" onPress={() => naming.set(true)} />}><View style={{ width: 150 }}><ListName value="" done={newList} /></View></If>
        </View>
      </If>
      <View style={{ marginTop: 2, marginHorizontal: -8, flexDirection: "row", alignItems: "center" }}>
        <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", alignItems: "center" }}>
          <Each of={chips()} key={(c) => c.part}>{(c) => <Chip title={c().title} symbol={c().symbol} full={c().full} open={part() === c().part} onPress={() => show(c().part)} />}</Each>
          <If when={t().note} else={<If when={able().includes(PICK)}><Chip title={say("关联笔记", "Link a note")} symbol="note.text" onPress={() => perform(() => pickNote(t()))} /></If>}>
            <Chip title={(t().noteTitle || say("笔记", "Note")).slice(0, 16)} symbol="note.text" full onPress={() => perform(() => openNote(t()))} />
            <Chip title={say("不关联了", "Unlink")} symbol="link.badge.plus" onPress={() => perform(() => change(id, { note: null, noteTitle: "" }))} />
          </If>
          <If when={kindOf(t())}><Chip title={fromText(t()).slice(0, 24)} symbol={SOURCES[kindOf(t())]} full onPress={() => perform(() => openSource(t()))} /></If>
          <If when={t().done === null && able().includes(CALENDAR)}><Chip title={say("放进日历", "Add to Calendar")} symbol="calendar.badge.plus" onPress={() => perform(() => toCalendar(t()))} /></If>
        </View>
        <Act bare title={say("删掉", "Delete")} symbol="trash" onPress={() => perform(() => remove(id))} />
        <View style={{ width: 6 }} />
        <Act title={say("好了", "Done")} strong onPress={async () => { await reschedule(); if (!wrong()) props.close(); }} />
      </View>
    </Sheet>
  );
}
/** 一排小字里的一样。 */
function Chip(props: { title: string; symbol: string; full?: boolean; open?: boolean; onPress: () => unknown }) {
  const ink = () => (props.open ? accent() : props.full ? page().text : page().sub);
  return (
    <View role="button" accessibilityLabel={props.title} accessibilityState={props.open === undefined ? undefined : { expanded: props.open }} onPress={() => void props.onPress()} hoverStyle={{ backgroundColor: page().selected }} style={{ height: 26, paddingHorizontal: 8, gap: 5, borderRadius: 7, flexDirection: "row", alignItems: "center", backgroundColor: props.open ? fade(accent(), 0.12) : "transparent" }}>
      <Symbol name={props.symbol} size={11} color={ink()} />
      <Text style={{ fontSize: 12, numberOfLines: 1, color: ink() }}>{props.title}</Text>
    </View>
  );
}
