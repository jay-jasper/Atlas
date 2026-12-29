// 时间轴：一条线从上往下走，过期、今天、明天、以后，圆圈就在线上，点一下打勾。写一句话，它自己落到该在的地方。
import { accent, Act, closePanel, Desk, DeskBar, fade, inkOn, look, Nothing, page, perform, say, SearchBox, Segments, Sheet, SideHead, SideItem, Symbol, toast, tools } from "atlas-sdk";
import { cleanup, computed, effect, type InputRef, type JSX, keymap, List, type ListRef, resource, signal, Text, untracked, View } from "nsh";
import { Input } from "nsh/base";
import { openSource } from "./inbox";
import { delays, type Group, inInbox, lay, momentOf, type Row, type Small, smallOf, smallText, type Todo } from "./plan";
import { allow, allowed, everything, flip, isReminder, reminders, wanted } from "./reminders";
import { fromText, kindOf } from "./source";
import { add, addList, byId, change, clock, last, later, lists, loaded, remove, renameList, today, todos, tomorrow, undo } from "./store";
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

/** 看哪些：全部、收件箱、提醒事项，或者 `list ` 加清单的名字。 */
type Scope = "all" | "inbox" | "reminders" | `list ${string}`;
const listOf = (scope: Scope) => (scope.startsWith("list ") ? scope.slice(5) : "");
const within = (scope: Scope): Todo[] => (scope === "all" ? everything() : scope === "reminders" ? reminders() : scope === "inbox" ? todos().filter(inInbox) : todos().filter((t) => t.list === listOf(scope)));

export function Timeline(props: { id?: string; settings?: boolean }) {
  const settings = signal(props.settings === true);
  const scope = signal<Scope>("all");
  const typed = signal("");
  const word = signal("");
  const all = signal(false);
  /** 展开着哪一件。 */
  const open = signal<string | null>(props.id ?? null);
  /** 正在给清单起名字；空的是新建。 */
  const naming = signal<string | null>(null);
  let box: InputRef | undefined;
  let finder: InputRef | undefined;
  let list: ListRef | undefined;
  const said = computed(() => (typed().trim() ? read(typed(), new Date(clock())) : null));
  const rows = computed(() => {
    const find = word().trim().toLowerCase();
    const minute = new Date(clock()).getHours() * 60 + new Date(clock()).getMinutes();
    const found = within(scope()).filter((t) => !find || `${t.title}\n${t.noteTitle}\n${t.memo}\n${t.steps}\n${t.sourceName}`.toLowerCase().includes(find));
    const laid = lay(found, today(), tomorrow(), minute, all() || find !== "");
    if (scope() === "inbox") {
      // 都没定日子，不用再写一遍；刚收的在最上面
      const fresh = laid.filter((r) => r.group === "none" && r.kind !== "head").reverse();
      return [...fresh, ...laid.filter((r) => r.group === "done")];
    }
    return find || scope() !== "all" ? laid.filter((r) => found.length > 0 && r.kind !== "free" && !(r.kind === "head" && !r.count)) : laid;
  });
  const left = (which: Scope) => within(which).filter((t) => t.done === null);
  const note = () => {
    if (scope() !== "all") return left(scope()).length ? say(`还有 ${left(scope()).length} 件`, `${left(scope()).length} left`) : "";
    const [now, late] = [left("all").filter((t) => t.day === today()).length, left("all").filter((t) => t.day !== null && t.day < today()).length];
    return [now ? say(`今天 ${now} 件`, `${now} today`) : say("今天没有要做的", "Nothing for today"), late ? say(`过期 ${late} 件`, `${late} late`) : ""].filter(Boolean).join(say("，", ", "));
  };
  const put = () => perform(async () => {
    const one = said();
    if (!one?.title) return;
    typed.set("");
    try {
      await add(one, { list: listOf(scope()) });
    } catch (error) {
      typed.set(typed() || `${one.title} ${one.day ?? ""}`.trim());
      throw error;
    }
  });
  const go = (next: Scope) => {
    settings.set(false);
    scope.set(next);
    open.set(null);
    all.set(false);
  };
  const saveName = (name: string) => perform(async () => {
    const from = naming();
    if (from === null) return;
    naming.set(null);
    if (!name.trim()) return;
    if (from) await renameList(from, name.trim());
    else await addList(name.trim());
    go(`list ${name.trim()}`);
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
  keymap.bind("escape", () => (naming() !== null ? naming.set(null) : settings() ? settings.set(false) : open() ? open.set(null) : word.set("")), here);
  const title = () => (settings() ? say("待办的设置", "To-do settings") : scope() === "all" ? say("时间轴", "Timeline") : scope() === "inbox" ? say("收件箱", "Inbox") : scope() === "reminders" ? say("提醒事项", "Reminders") : listOf(scope()));
  const Item = (p: { to: Scope; title: string; symbol: string }) => <SideItem title={p.title} symbol={p.symbol} count={left(p.to).length || ""} on={!settings() && scope() === p.to} onPress={() => go(p.to)} />;
  const Naming = () => <ListName value={naming() ?? ""} done={(name) => void saveName(name)} />;
  const empty = (): { symbol: string; title: string; note?: string } =>
    word() ? { symbol: "magnifyingglass", title: say(`没有“${word()}”`, `No results for “${word()}”`) }
    : scope() === "inbox" ? { symbol: "tray", title: say("收件箱是空的", "Your inbox is empty"), note: say("在别的应用里选中文字、网址或文件，搜“收进待办”，先放这里", "Select text, a link or files in any app, then search for “Add the selection to To-do”") }
    : scope() === "reminders" ? { symbol: "checklist", title: say("提醒事项里都做完了", "Nothing left in Reminders") }
    : { symbol: "list.bullet", title: say("这个清单还是空的", "This list is empty"), note: say("在上面写一句，就放进这里", "Type a line above to add one here") };

  return (
    <Desk
      sideWidth={196}
      side={
        <>
          <View role="tablist" style={{ gap: 2 }}>
            <Item to="all" title={say("时间轴", "Timeline")} symbol="calendar.day.timeline.left" />
            <Item to="inbox" title={say("收件箱", "Inbox")} symbol="tray" />
            <If when={wanted()}><Item to="reminders" title={say("提醒事项", "Reminders")} symbol="checklist" /></If>
          </View>
          <SideHead action={<Act bare symbol="plus" title={say("新建清单", "New list")} onPress={() => naming.set("")} />}>{say("清单", "Lists")}</SideHead>
          <Each of={lists()} key={(name) => name}>
            {(name) => <If when={naming() !== name()} else={<Naming />}><Item to={`list ${name()}`} title={name()} symbol="list.bullet" /></If>}
          </Each>
          <If when={naming() === ""}><Naming /></If>
          <View style={{ height: 14 }} />
          <SideItem title={say("设置", "Settings")} symbol="slider.horizontal.3" on={settings()} onPress={() => settings.set(true)} />
        </>
      }
    >
      <DeskBar title={title()} note={loaded() && !settings() ? note() : ""}>
        <If when={settings() ? "" : listOf(scope())}>
          {(name) => (
            <>
              <Act bare symbol="pencil" title={say("给清单改名", "Rename list")} onPress={() => naming.set(name())} />
              <Act bare symbol="folder.badge.minus" title={say("去掉这个清单，事情留下", "Remove this list and keep its to-dos")} onPress={() => perform(async () => { const gone = name(); go("all"); await renameList(gone, ""); })} />
            </>
          )}
        </If>
        <If when={!settings()}><SearchBox handle={(node) => (finder = node)} label={say("找一件事", "Find")} width={170} value={word()} onChange={word.set} /></If>
      </DeskBar>
      <If when={!settings()} else={<Habits />}>
      <If when={scope() !== "reminders"} else={<Text style={{ paddingHorizontal: 22, paddingBottom: 10, fontSize: 12, lineHeight: 17, color: page().sub }}>{say("系统“提醒事项”里没做完的，在这里打勾，那边也会打勾", "What’s left in Apple Reminders. Tick it here and it’s ticked there too")}</Text>}>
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
      </If>
      <If when={scope() === "reminders" && allowed() === false} else={
      <If when={!loaded() || rows().length > 0} else={<Nothing {...empty()} />}>
        <List ref={list} each={loaded() ? rows() : []} keyExtractor={(r) => r.id} estimatedItemSize={44} style={{ flex: 1 }} footer={<Along group={within(scope()).some((t) => t.done !== null) ? "done" : "none"}><View style={{ height: 84 }} /></Along>}>
          {(row) => <Each of={[row()]} key={(r) => `${r.kind} ${r.id}`}>{(r) => <Line row={r()} scope={scope()} open={open()} pick={(id) => open.set(open() === id ? null : id)} all={() => all.set(true)} />}</Each>}
        </List>
      </If>
      }>
        <Nothing symbol="checklist" title={say("还看不到提醒事项", "Can’t see Reminders yet")} note={say("要你允许 Atlas 读写提醒事项。只列出来和打勾，别的都不动", "Allow Atlas to use Reminders. It only lists them and ticks them off")}><Act strong title={say("允许", "Allow")} onPress={() => perform(allow)} /></Nothing>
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

function ListName(props: { value: string; done: (name: string) => void }) {
  const name = signal(untracked(() => props.value));
  return (
    <Input
      autoFocus autoCorrect={false} accessibilityLabel={say("清单的名字", "List name")} placeholder={say("清单的名字", "List name")}
      value={name()} onChange={({ value }) => name.set(value)} onSubmit={() => props.done(name())} onBlur={() => props.done(name())}
      style={{ height: 32, paddingHorizontal: 12, borderRadius: 9, fontSize: 13, color: page().text, placeholderColor: page().sub, backgroundColor: page().selected }}
    />
  );
}

const GROUPS: Record<Group, () => string> = {
  late: () => say("过期了", "Late"), today: () => say("今天", "Today"), tomorrow: () => say("明天", "Tomorrow"), later: () => "", none: () => say("没定日子", "No date"), done: () => say("做完的", "Done"),
};
function Line(props: { row: Row; scope: Scope; open: string | null; pick: (id: string) => void; all: () => void }) {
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
  return <One todo={(props.row as Extract<Row, { kind: "todo" }>).todo} group={group} scope={props.scope} open={props.open === props.row.id} pick={() => props.pick(props.row.id)} />;
}

function One(props: { todo: Todo; group: Group; scope: Scope; open: boolean; pick: () => void }) {
  const t = () => props.todo;
  const done = () => t().done !== null;
  const strong = () => props.group === "today" || props.group === "late";
  const time = () => (done() ? dayText(keyOf(new Date(t().done!))) : props.group === "late" ? say(`晚了 ${lateDays(t().day!)} 天`, `${lateDays(t().day!)} d late`) : t().time === null ? "" : timeText(t().time!));
  const steps = () => smallOf(t());
  const more = () => [
    props.group === "late" ? whenText(t()) : repeatText(t()),
    t().list !== listOf(props.scope) ? t().list : "",
    steps().length ? say(`${steps().filter((s) => s.done).length}/${steps().length} 步`, `${steps().filter((s) => s.done).length} of ${steps().length} steps`) : "",
    // 收进来的长文字，第一行就是标题，不写两遍
    t().memo.startsWith(t().title) ? "" : t().memo.split("\n")[0]!.slice(0, 60),
  ].filter(Boolean).join(say("，", ", "));
  const from = () => (!kindOf(t()) || props.scope === "reminders" ? "" : kindOf(t()) === "file" ? say("打开文件", "Open the file") : fromText(t()));
  return (
    <Along
      group={props.group}
      time={time()}
      strong={strong()}
      nodeTop={6}
      node={
        <View role="checkbox" accessibilityLabel={t().title} accessibilityState={{ checked: done() }} onPress={() => void perform(() => flip(t().id))} style={{ width: 28, height: 28, alignItems: "center", justifyContent: "center" }}>
          <View hoverStyle={{ borderColor: accent() }} style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 2, alignItems: "center", justifyContent: "center", borderColor: done() || props.group === "today" ? accent() : page().sub, backgroundColor: done() ? accent() : page().panel }}>
            <If when={done()}><Text style={{ fontSize: 11, lineHeight: 14, fontWeight: 700, color: inkOn(accent()) }}>✓</Text></If>
          </View>
        </View>
      }
    >
      <If when={!props.open} else={isReminder(t().id) ? <Remote todo={t()} close={props.pick} /> : <Edit todo={t()} close={props.pick} />}>
        <View role="button" accessibilityLabel={say(`改“${t().title}”`, `Edit “${t().title}”`)} accessibilityState={{ expanded: false }} onPress={props.pick} hoverStyle={{ backgroundColor: page().selected }} style={{ minHeight: 40, paddingHorizontal: 14, paddingVertical: 9, gap: 3, borderRadius: 10 }}>
          <Text style={{ fontSize: 15, lineHeight: 22, numberOfLines: 3, fontWeight: props.group === "today" ? 500 : 400, color: done() ? page().sub : page().text, textDecorationLine: done() ? "line-through" : "none" }}>{t().title}</Text>
          <If when={more() || t().note || from()}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
              <If when={more()}>{(text) => <Text style={{ flexShrink: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{text()}</Text>}</If>
              <If when={from()}>
                {(name) => (
                  <View role="link" accessibilityLabel={say(`打开“${name()}”`, `Open “${name()}”`)} onPress={() => void perform(() => openSource(t()))} hoverStyle={{ opacity: 0.7 }} style={{ flexShrink: 1, maxWidth: 220, flexDirection: "row", alignItems: "center", gap: 5 }}>
                    <Symbol name={SOURCES[kindOf(t())]} size={12} color={accent()} />
                    <Text style={{ flexShrink: 1, fontSize: 12, numberOfLines: 1, color: accent() }}>{name()}</Text>
                  </View>
                )}
              </If>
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

const SOURCES = { file: "doc", link: "link", app: "app", "": "" };
/** 提醒事项里的：只看和打勾，要改就去那边。 */
function Remote(props: { todo: Todo; close: () => void }) {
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
    <View style={{ flex: 1, gap: 2 }}>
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

function Edit(props: { todo: Todo; close: () => void }) {
  const t = () => props.todo;
  const { id } = props.todo;
  const title = signal(props.todo.title);
  const when = signal("");
  const wrong = signal("");
  const memo = signal(props.todo.memo);
  /** 正在写新清单的名字。 */
  const naming = signal(false);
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
  const jot = () => perform(async () => { if (byId(id) && memo().trim() !== t().memo) await change(id, { memo: memo().trim() }); });
  cleanup(() => void rename().then(jot));
  const came = () => t().done === null && t().day !== null && t().time !== null && (t().told === `${t().day} ${t().time}` || momentOf(t().day!, t().time!) <= clock());
  const newList = (name: string) => { naming.set(false); if (name.trim()) void perform(async () => { await addList(name.trim()); await change(id, { list: name.trim() }); }); };
  const days = () => {
    const monday = plus(today(), ((8 - new Date(clock()).getDay()) % 7) || 7);
    return [{ day: today(), name: say("今天", "Today") }, { day: tomorrow(), name: say("明天", "Tomorrow") }, ...(monday === tomorrow() ? [] : [{ day: monday, name: say("下周一", "Next Monday") }]), { day: null, name: say("不定日子", "No date") }];
  };
  const field = { height: 32, paddingHorizontal: 10, borderRadius: 8, fontSize: 14, color: page().text, placeholderColor: page().sub, backgroundColor: page().selected } as const;
  const name = (text: string) => <Text style={{ width: 44, paddingTop: 6, fontSize: 12, lineHeight: 16, color: page().sub }}>{text}</Text>;
  return (
    <Sheet style={{ marginBottom: 12, padding: 14, paddingTop: 4, gap: 12 }}>
      <Input multiline submitBehavior="submit" accessibilityLabel={say("要做的事", "What to do")} value={title()} onChange={({ value }) => title.set(value)} onBlur={() => void rename()} onSubmit={() => void rename()} style={{ minHeight: 32, paddingVertical: 5, fontSize: 15, lineHeight: 22, fontWeight: 600, color: page().text, outlineWidth: 0 }} />
      <If when={came()}>
        <View style={{ flexDirection: "row", gap: 8 }}>
          {name(say("推迟", "Later"))}
          <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            <Each of={delays(t(), clock())} key={(d) => d.id}>
              {(d) => <Act title={d().id === "soon" ? say("10 分钟后", "In 10 min") : d().id === "tonight" ? say(`今晚 ${timeText(d().time!)}`, `Tonight ${timeText(d().time!)}`) : say(`明天 ${timeText(d().time!)}`, `Tomorrow ${timeText(d().time!)}`)} onPress={() => perform(async () => { const at = delays(t(), Date.now()).find((one) => one.id === d().id) ?? d(); props.close(); await later(id, at.day, at.time); })} />}
            </Each>
          </View>
        </View>
      </If>
      <View style={{ flexDirection: "row", gap: 8 }}>
        {name(say("备注", "Notes"))}
        <Input multiline accessibilityLabel={say("备注", "Notes")} placeholder={say("想记的都写在这里", "Anything worth keeping")} value={memo()} onChange={({ value }) => memo.set(value)} onBlur={() => void jot()} style={{ flex: 1, minHeight: 32, maxHeight: 160, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, fontSize: 14, lineHeight: 20, color: page().text, placeholderColor: page().sub, backgroundColor: page().selected }} />
      </View>
      <View style={{ flexDirection: "row", gap: 8 }}>
        {name(say("步骤", "Steps"))}
        <Steps all={smallOf(t())} change={(all) => void perform(() => change(id, { steps: smallText(all) }))} />
      </View>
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
        {name(say("清单", "List"))}
        <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          <Each of={lists()} key={(one) => one}>{(one) => <Act title={one()} on={t().list === one()} onPress={() => perform(() => change(id, { list: t().list === one() ? "" : one() }))} />}</Each>
          <If when={naming()} else={<Act title={say("新建清单", "New list")} symbol="plus" onPress={() => naming.set(true)} />}><View style={{ width: 150 }}><ListName value="" done={newList} /></View></If>
        </View>
      </View>
      <If when={kindOf(t())}>
        <View style={{ flexDirection: "row", gap: 8 }}>
          {name(say("来自", "From"))}
          <View style={{ flex: 1, flexDirection: "row" }}><Act title={fromText(t()).slice(0, 40)} symbol={SOURCES[kindOf(t())]} onPress={() => perform(() => openSource(t()))} /></View>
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
