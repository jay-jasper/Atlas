// 时间轴上的一行行：日子、一件事、现在、空着的一段。每一行都能接住拖过来的，放哪边、会是几点，松手以前就写出来。
import { accent, Act, fade, inkOn, look, page, perform, say, Symbol } from "atlas-sdk";
import { type JSX, Text, View } from "nsh";
import type { Point } from "nsh";
import { Edit, openNote, Remote, SOURCES } from "./Edit";
import { openSource } from "./inbox";
import { type Drop, type Group, inInbox, type Row, smallOf, type Todo } from "./plan";
import { flip, isReminder } from "./reminders";
import { fromText, kindOf } from "./source";
import { clock, move, today, todos } from "./store";
import { keyOf } from "../shared/when";
import { dayText, lateDays, lengthText, longDay, repeatText, timeText, whenText } from "./words";

const [TIMES, RAIL, WIDEST] = [92, 40, 860];
const soft = () => fade(page().text, look().dark ? 0.24 : 0.16);

/** 正拖到哪一行、上半边还是下半边、放下会怎样。 */
export interface Over { id: string; below: boolean; to: Drop }
/** 时间轴要行替它做的。 */
export interface Hands {
  /** 正看着的清单，行里就不再写它。 */
  list: string;
  reminders: boolean;
  open: string | null;
  /** 打开时光标就放在“什么时候”里。 */
  dates: boolean;
  /** 键盘选到的。没按过方向键是空的。 */
  on: string | null;
  over: Over | null;
  pick: (id: string) => void;
  menu: (todo: Todo, at: Point) => void;
  hover: (row: string, id: string, below: boolean) => void;
  leave: (row: string) => void;
  drop: (row: string, id: string, below: boolean) => void;
  all: () => void;
  tidy: () => void;
  /** 这里有没有能挪的过期的。 */
  late: boolean;
  review: () => void;
  /** 把例子填进输入框，不直接建。 */
  example: (text: string) => void;
}

/** 一行：左边是几点，中间是线，右边是内容。线由每一行自己画一段，接起来就是一条。 */
export function Along(props: { group: Group | "start"; time?: string; strong?: boolean; node?: JSX.Element; nodeTop?: number; row?: string; hands?: Hands; children?: JSX.Element }) {
  const line = () => (props.group === "today" ? { width: 3, left: RAIL / 2 - 1.5, color: accent() } : { width: 2, left: RAIL / 2 - 1, color: props.group === "done" ? fade(accent(), 0.4) : soft() });
  const over = () => (props.row !== undefined && props.hands?.over?.id === props.row ? props.hands.over : null);
  const at = (use: "hover" | "drop") => props.hands && props.row !== undefined ? (e: { value: unknown; y: number; height: number }) => props.hands![use](props.row!, (e.value as { todo: string }).todo, e.y >= e.height / 2) : undefined;
  return (
    <View onDragOver={at("hover")} onDrop={at("drop")} onDragLeave={props.hands ? () => props.hands!.leave(props.row!) : undefined} style={{ alignItems: "center" }}>
      <View style={{ width: "100%", maxWidth: WIDEST, paddingRight: 24, flexDirection: "row" }}>
        <Text style={{ width: TIMES, paddingTop: 11, textAlign: "right", fontSize: 12, lineHeight: 18, numberOfLines: 1, fontVariant: ["tabular-nums"], fontWeight: props.strong ? 600 : 400, color: props.strong ? page().text : page().sub }}>{props.time ?? ""}</Text>
        <View style={{ width: RAIL }}>
          <If when={props.group === "none"} else={<View style={{ position: "absolute", top: props.group === "start" ? (props.nodeTop ?? 0) : 0, bottom: 0, left: line().left, width: line().width, backgroundColor: line().color }} />}>
            <View style={{ position: "absolute", top: 0, bottom: 0, left: RAIL / 2 - 1, width: 0, borderLeftWidth: 2, borderStyle: "dashed", borderColor: soft() }} />
          </If>
          <View style={{ position: "absolute", top: props.nodeTop ?? 0, left: 0, right: 0, alignItems: "center" }}>{props.node}</View>
        </View>
        <View style={{ flex: 1 }}>{props.children}</View>
        <If when={over()}>
          {(o) => (
            <View style={{ position: "absolute", left: TIMES + RAIL / 2 - 4, right: 24, ...(o().below ? { bottom: -1 } : { top: -1 }), height: 2, borderRadius: 1, backgroundColor: accent(), pointerEvents: "none" }}>
              <View style={{ position: "absolute", right: 0, top: -10, height: 22, paddingHorizontal: 9, borderRadius: 11, justifyContent: "center", backgroundColor: accent() }}><Text style={{ fontSize: 11, fontWeight: 600, fontVariant: ["tabular-nums"], color: inkOn(accent()) }}>{landing(o().to)}</Text></View>
            </View>
          )}
        </If>
      </View>
    </View>
  );
}
/** 松手会落在哪：“今天 16:30”。 */
const landing = (to: Drop) => (to.day === null ? say("不设日期", "No date") : `${dayText(to.day)}${typeof to.time === "number" ? ` ${timeText(to.time)}` : ""}`);

const GROUPS: Record<Group, () => string> = {
  late: () => say("已过期", "Overdue"), today: () => say("今天", "Today"), tomorrow: () => say("明天", "Tomorrow"), later: () => "", none: () => say("未设日期", "No date"), done: () => say("之前完成的", "Completed earlier"),
};
/** 今天还剩几件、做完几件。 */
const sum = (left: number, done: number) => (!left ? (done ? say(`已全部完成，共 ${done} 件`, `All ${done} done`) : "") : done ? say(`还剩 ${left} 件，已完成 ${done} 件`, `${left} left, ${done} done`) : say(`还剩 ${left} 件`, `${left} left`));

export function Line(props: { row: Row; hands: Hands }) {
  const { kind, group, id } = props.row; // 编号里带着种类，同一行不会变；一件事会换组，不能先记下
  const minute = () => new Date(clock()).getHours() * 60 + new Date(clock()).getMinutes();
  if (kind === "head") {
    const head = () => props.row as Extract<Row, { kind: "head" }>;
    const big = group === "today";
    const side = () => (big ? [sum(head().count, head().done), longDay(head().day!)].filter(Boolean).join(say("，", ", ")) : group === "tomorrow" ? longDay(head().day!) : group === "late" ? String(head().count || "") : "");
    return (
      <Along group={group} row={id} hands={props.hands} nodeTop={big ? 25 : 27} node={<View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: big ? accent() : page().panel, borderWidth: big ? 0 : 2, borderColor: group === "done" ? accent() : page().sub }} />}>
        <View style={{ paddingTop: big ? 14 : 18, paddingBottom: 4, paddingHorizontal: 14, gap: 8, flexDirection: "row", alignItems: "baseline" }}>
          <Text role="header" style={{ fontSize: big ? 24 : 15, fontWeight: 700, color: page().text }}>{group === "later" ? longDay(head().day!) : GROUPS[group]()}</Text>
          <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{side()}</Text>
          <If when={group === "late" && props.hands.late}>
            <View style={{ height: 20, flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Act title={say("全部移到今天", "Move all to today")} onPress={props.hands.tidy} />
              <Act title={say("逐个处理", "Go through them")} onPress={props.hands.review} />
            </View>
          </If>
        </View>
      </Along>
    );
  }
  if (kind === "now") return <Along group="today" row={id} hands={props.hands} time={timeText(minute())} strong nodeTop={15} node={<View style={{ width: 11, height: 11, borderRadius: 6, backgroundColor: accent() }} />}><View style={{ height: 40, paddingHorizontal: 14, justifyContent: "center" }}><View style={{ height: 1, backgroundColor: fade(accent(), 0.5) }} /></View></Along>;
  if (kind === "gap") {
    const gap = () => props.row as Extract<Row, { kind: "gap" }>;
    // 一刻钟以内的零头不写，空多久是估计
    const long = () => lengthText(Math.floor((gap().to - gap().from) / 30) * 30);
    return <Along group="today" row={id} hands={props.hands}><Text style={{ height: 30, paddingHorizontal: 14, paddingTop: 6, fontSize: 12, lineHeight: 17, color: page().sub }}>{say(`空闲 ${long()}`, `${long()} free`)}</Text></Along>;
  }
  if (kind === "free") return <Along group="today" row={id} hands={props.hands}><Free example={props.hands.example} /></Along>;
  if (kind === "more") return <Along group="done"><View style={{ paddingHorizontal: 10, paddingVertical: 6, flexDirection: "row" }}><Act title={say(`查看全部 ${(props.row as Extract<Row, { kind: "more" }>).count} 件`, `Show all ${(props.row as Extract<Row, { kind: "more" }>).count}`)} onPress={props.hands.all} /></View></Along>;
  return <One todo={(props.row as Extract<Row, { kind: "todo" }>).todo} group={props.row.group} hands={props.hands} />;
}

/** 今天空着：收件箱里有的先拿三件出来，一件也没有就给三句例子。 */
function Free(props: { example: (text: string) => void }) {
  const waiting = () => todos().filter((t) => t.done === null && inInbox(t)).sort((a, b) => b.made - a.made).slice(0, 3);
  const examples = () => [say("明天下午三点 交周报", "Tomorrow 3pm send the report"), say("每周五 给植物浇水", "Every Friday water the plants"), say("半小时后 关火", "In 30 minutes turn off the stove")];
  const line = { minHeight: 36, paddingHorizontal: 14, gap: 10, borderRadius: 10, flexDirection: "row", alignItems: "center" } as const;
  return (
    <View style={{ paddingTop: 4, paddingBottom: 12, gap: 2 }}>
      <Text style={{ paddingHorizontal: 14, paddingBottom: 6, fontSize: 14, lineHeight: 20, color: page().sub }}>{!todos().length ? say("还没有待办。输入一条，或从下面的示例开始", "No to-dos yet. Type one, or start from one of these") : waiting().length ? say("今天没有安排。收件箱中有以下内容待处理", "Nothing planned today. These are waiting in your inbox") : say("今天没有安排", "Nothing planned today")}</Text>
      <If when={todos().length} else={
        <Each of={examples()} key="index">{(text) => <View role="button" accessibilityLabel={text()} onPress={() => props.example(text())} hoverStyle={{ backgroundColor: page().selected }} style={line}><Symbol name="text.cursor" size={12} color={accent()} /><Text style={{ flex: 1, fontSize: 14, color: page().text }}>{text()}</Text></View>}</Each>
      }>
        <Each of={waiting()} key={(t) => t.id}>{(t) => <View style={line}><Text style={{ flex: 1, fontSize: 14, numberOfLines: 1, color: page().text }}>{t().title}</Text><Act title={say("今天做", "Do today")} onPress={() => perform(() => move([t().id], { day: today() }))} /></View>}</Each>
      </If>
    </View>
  );
}

function One(props: { todo: Todo; group: Group; hands: Hands }) {
  const t = () => props.todo;
  const { id } = props.todo;
  const done = () => t().done !== null;
  const strong = () => !done() && (props.group === "today" || props.group === "late");
  const time = () => (props.group === "done" ? dayText(keyOf(new Date(t().done!))) : done() && props.group === "late" ? say("已完成", "Done") : props.group === "late" ? say(`已过期 ${lateDays(t().day!)} 天`, `${lateDays(t().day!)} d overdue`) : t().time === null ? "" : timeText(t().time!));
  const steps = () => smallOf(t());
  const more = () => [
    props.group === "late" ? whenText(t()) : repeatText(t()),
    t().list !== props.hands.list ? t().list : "",
    steps().length ? say(`${steps().filter((s) => s.done).length}/${steps().length} 步`, `${steps().filter((s) => s.done).length} of ${steps().length} steps`) : "",
    // 收进来的长文字，第一行就是标题，不写两遍
    t().memo.startsWith(t().title) ? "" : t().memo.split("\n")[0]!.slice(0, 60),
  ].filter(Boolean).join(say("，", ", "));
  const from = () => (!kindOf(t()) || props.hands.reminders ? "" : kindOf(t()) === "file" ? say("打开文件", "Open file") : fromText(t()));
  const on = () => props.hands.on === id;
  const close = () => props.hands.pick(id);
  return (
    <Along
      group={props.group}
      row={id}
      hands={props.hands}
      time={time()}
      strong={strong()}
      nodeTop={6}
      node={
        <View role="checkbox" accessibilityLabel={t().title} accessibilityState={{ checked: done() }} onPress={() => void perform(() => flip(id))} style={{ width: 28, height: 28, alignItems: "center", justifyContent: "center" }}>
          <View hoverStyle={{ borderColor: accent() }} style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 2, alignItems: "center", justifyContent: "center", borderColor: done() || props.group === "today" ? accent() : page().sub, backgroundColor: done() ? accent() : page().panel }}>
            <If when={done()}><Text style={{ fontSize: 11, lineHeight: 14, fontWeight: 700, color: inkOn(accent()) }}>✓</Text></If>
          </View>
        </View>
      }
    >
      <If when={props.hands.open !== id} else={isReminder(id) ? <Remote todo={t()} close={close} /> : <Edit todo={t()} dates={props.hands.dates} close={close} />}>
        <View
          role="button"
          accessibilityLabel={say(`编辑“${t().title}”`, `Edit “${t().title}”`)}
          accessibilityState={{ expanded: false, selected: on() }}
          onPress={close}
          onContextMenu={({ pagePosition }) => props.hands.menu(t(), pagePosition)}
          dragValue={done() || isReminder(id) ? undefined : { todo: id }}
          dragPreview={<Lifted title={t().title} />}
          hoverStyle={{ backgroundColor: page().selected }}
          style={{ minHeight: 40, paddingHorizontal: 14, paddingVertical: 9, gap: 3, borderRadius: 10, backgroundColor: on() ? page().selected : "transparent", boxShadow: on() ? `0 0 0 2px ${accent()}` : "none" }}
        >
          <View style={{ flexDirection: "row", gap: 12, opacity: done() ? 0.6 : 1 }}>
            <Text style={{ flex: 1, fontSize: 15, lineHeight: 22, numberOfLines: 3, fontWeight: strong() ? 500 : 400, color: page().text, textDecorationLine: done() ? "line-through" : "none" }}>{t().title}</Text>
            <If when={t().minutes}>{(n) => <Text style={{ fontSize: 12, lineHeight: 22, fontVariant: ["tabular-nums"], color: page().sub }}>{lengthText(n())}</Text>}</If>
          </View>
          <If when={!done() && (more() || t().note || from())}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
              <If when={more()}>{(text) => <Text style={{ flexShrink: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{text()}</Text>}</If>
              <If when={from()}>{(name) => <Jump label={say(`打开“${name()}”`, `Open “${name()}”`)} name={name()} symbol={SOURCES[kindOf(t())]} go={() => openSource(t())} />}</If>
              <If when={t().note}><Jump label={say(`打开笔记“${t().noteTitle}”`, `Open the note “${t().noteTitle}”`)} name={t().noteTitle || say("笔记", "Note")} symbol="note.text" go={() => openNote(t())} /></If>
            </View>
          </If>
        </View>
      </If>
    </Along>
  );
}

const Jump = (props: { label: string; name: string; symbol: string; go: () => unknown }) => (
  <View role="link" accessibilityLabel={props.label} onPress={() => void perform(props.go)} hoverStyle={{ opacity: 0.7 }} style={{ flexShrink: 1, maxWidth: 220, flexDirection: "row", alignItems: "center", gap: 5 }}>
    <Symbol name={props.symbol} size={12} color={accent()} />
    <Text style={{ flexShrink: 1, fontSize: 12, numberOfLines: 1, color: accent() }}>{props.name}</Text>
  </View>
);
/** 拖起来的样子：抬高一点。 */
export const Lifted = (props: { title: string }) => (
  <View style={{ paddingVertical: 9, paddingHorizontal: 14, borderRadius: 10, backgroundColor: page().water, boxShadow: "0 8px 22px rgba(0, 0, 0, 0.26)" }}><Text style={{ maxWidth: 260, fontSize: 14, fontWeight: 500, numberOfLines: 1, color: page().text }}>{props.title}</Text></View>
);
