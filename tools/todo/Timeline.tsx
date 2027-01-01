// 时间轴：一条线从上往下走，过期、今天、明天、以后，圆圈就在线上，点一下打勾。写一句话，它自己落到该在的地方。
import { accent, Act, Desk, DeskBar, fade, inkOn, Nothing, page, perform, say, SearchBox, SideHead, SideItem, Symbol } from "atlas-sdk";
import { cleanup, computed, effect, type InputRef, type JSX, keymap, LayoutAnimation, List, type ListRef, type Point, signal, Text, untracked, View } from "nsh";
import { Input } from "nsh/base";
import { Menu } from "nsh/desktop";
import { BESIDE, Day } from "./Day";
import { deedsOf, look as lookAround, menuFor, putInNew, type Ways } from "./deeds";
import { ListName } from "./Edit";
import { beside, mac, showBeside, watchEvents } from "./events";
import { Habits } from "./Habits";
import { type Drop, dropAt, inInbox, lay, nudge, type Row, type Todo, understand } from "./plan";
import { allow, allowed, connect, everything, flip, isReminder, reminders, trouble, wanted } from "./reminders";
import { Along, type Hands, Line, type Over } from "./Rows";
import { add, addList, byId, change, clock, last, lists, loaded, move, remove, renameList, today, todos, tomorrow, undo } from "./store";
import { plus } from "../shared/when";
import { dayText, lateDays, lengthText, whenText } from "./words";

/** 看哪些：全部、收件箱、提醒事项，或者 `list ` 加清单的名字。 */
type Scope = "all" | "inbox" | "reminders" | `list ${string}`;
const listOf = (scope: Scope) => (scope.startsWith("list ") ? scope.slice(5) : "");
const within = (scope: Scope): Todo[] => (scope === "all" ? everything() : scope === "reminders" ? reminders() : scope === "inbox" ? todos().filter(inInbox) : todos().filter((t) => t.list === listOf(scope)));
/** 右边那一栏放得下、不盖住时间轴的宽度。 */
const ROOM = 900;
const SIDE = 196;
/** 事情换地方时滑过去，不是跳过去。系统关了动态效果就不滑。 */
const glide = () => LayoutAnimation.configureNext({ duration: 200, create: { type: "easeOut", property: "opacity" }, update: { type: "easeOut" }, delete: { type: "easeOut", property: "opacity" } });

export function Timeline(props: { id?: string; settings?: boolean }) {
  const settings = signal(props.settings === true);
  const scope = signal<Scope>("all");
  const typed = signal("");
  const word = signal("");
  const all = signal(false);
  const width = signal(920);
  /** 展开着哪一件；`dates` 是一打开就写什么时候。 */
  const open = signal<string | null>(props.id ?? null);
  const dates = signal(false);
  /** 键盘选到哪一件。没按过方向键就没有。 */
  const on = signal<string | null>(null);
  const over = signal<Over | null>(null);
  /** 正在给清单起名字；空的是新建，`into` 是建好放进去的那件。 */
  const naming = signal<{ from: string; into?: string } | null>(null);
  /** 一件件看过期的：跳过的有哪些。 */
  const review = signal<string[] | null>(null);
  let box: InputRef | undefined;
  let finder: InputRef | undefined;
  let list: ListRef | undefined;
  lookAround();
  if (mac) void beside.ready.then((yes) => { if (yes) watchEvents(); });
  const minute = () => new Date(clock()).getHours() * 60 + new Date(clock()).getMinutes();
  const said = computed(() => (typed().trim() ? understand(typed(), new Date(clock())) : null));
  const rows = computed((): Row[] => {
    const find = word().trim().toLowerCase();
    const found = within(scope()).filter((t) => !find || `${t.title}\n${t.noteTitle}\n${t.memo}\n${t.steps}\n${t.sourceName}`.toLowerCase().includes(find));
    const laid = lay(found, today(), tomorrow(), minute(), all() || find !== "");
    if (scope() === "inbox") {
      // 都没定日子，不用再写一遍；刚收的在最上面
      const fresh = laid.filter((r) => r.group === "none" && r.kind !== "head").reverse();
      return [...fresh, ...laid.filter((r) => r.group === "done")];
    }
    return find || scope() !== "all" ? laid.filter((r) => found.length > 0 && r.kind !== "free" && r.kind !== "gap" && !(r.kind === "head" && !r.count && !r.done)) : laid;
  });
  const left = (which: Scope) => within(which).filter((t) => t.done === null);
  /** 正看着的这些里过期的；提醒事项的日子归它自己管。 */
  const late = () => within(scope()).filter((t) => !isReminder(t.id) && t.done === null && t.day !== null && t.day < today()).sort((a, b) => a.day!.localeCompare(b.day!));
  const put = () => perform(async () => {
    const one = said();
    if (!one?.title) return;
    const whole = typed();
    typed.set("");
    glide();
    try {
      const { id } = await add(one, { list: listOf(scope()), minutes: one.minutes });
      const at = untracked(rows).findIndex((r) => r.id === id);
      if (at >= 0) list?.scrollToIndex({ index: at, viewPosition: 0.5, animated: true });
    } catch (error) {
      typed.set(typed() || whole);
      throw error;
    }
  });
  const go = (next: Scope) => {
    settings.set(false);
    scope.set(next);
    open.set(null);
    on.set(null);
    review.set(null);
    all.set(false);
  };
  const saveName = (name: string) => perform(async () => {
    const now = naming();
    if (!now) return;
    naming.set(null);
    if (!name.trim()) return;
    if (now.into) return putInNew(now.into, name.trim());
    if (now.from) await renameList(now.from, name.trim());
    else await addList(name.trim());
    go(`list ${name.trim()}`);
  });

  // 键盘：方向键选，选到的那件才认下面这些键
  const lines = () => rows().flatMap((r) => (r.kind === "todo" ? [r.todo] : []));
  const picked = () => lines().find((t) => t.id === on());
  const show = (id: string) => { const at = rows().findIndex((r) => r.id === id); if (at >= 0) list?.scrollToIndex({ index: at, viewPosition: 0.5, animated: false }); };
  const step = (by: 1 | -1) => {
    const now = lines();
    const at = now.findIndex((t) => t.id === on());
    // 第一次从今天还没做的开始，不从很久以前的
    const start = Math.max(0, now.findIndex((t) => t.done === null && (t.day ?? "9") >= today()));
    const next = now[at < 0 ? start : Math.min(now.length - 1, Math.max(0, at + by))];
    if (!next) return;
    on.set(next.id);
    show(next.id);
  };
  const ways: Ways = {
    dates: (t) => { dates.set(true); open.set(t.id); },
    name: (t) => naming.set({ from: "", into: t.id }),
  };
  /** 做完以后选中的还在原来那一格：重复的会换编号，删掉的轮到下一件。 */
  const act = (work: () => unknown) => perform(async () => {
    const before = lines();
    const at = before.findIndex((t) => t.id === on());
    glide();
    await work();
    if (at < 0) return;
    const now = lines();
    const once = now.find((t) => t.id.startsWith(`${before[at]!.id}@`) && !before.some((b) => b.id === t.id));
    if (once) on.set(once.id);
    else if (!now.some((t) => t.id === on())) on.set(now[Math.min(at, now.length - 1)]?.id ?? null);
  });
  const pick = (id: string) => { dates.set(false); open.set(open() === id ? null : id); };
  const busy = () => settings() || review() !== null;
  const quiet = { when: "notEditing", scope: "window" } as const;
  for (const [key, by] of [["up", -1], ["down", 1]] as const) {
    keymap.bind(key, () => busy() || step(by), { ...quiet, repeat: true });
    keymap.bind(`alt+${key}`, () => {
      const to = on() && !busy() ? nudge(rows(), on()!, by, today()) : null;
      if (to) void act(() => move([on()!], to));
    }, { ...quiet, repeat: true });
  }
  effect(() => {
    const t = picked();
    if (!t || busy()) return;
    keymap.bind("enter", () => pick(t.id), { ...quiet, overFocused: "pointer" });
    for (const deed of deedsOf(t, ways)) if (deed.key && deed.run) keymap.bind(deed.key, () => void act(deed.run!), { ...quiet, overFocused: "pointer" });
  });

  // 拖：每一行都能接，松手以前先算好会落在哪
  const target = (row: string, id: string, below: boolean): Drop | null => { const one = byId(id); return one ? dropAt(rows(), rows().findIndex((r) => r.id === row), below, one, today(), minute()) : null; };
  const hands: Hands = {
    get list() { return listOf(scope()); },
    get reminders() { return scope() === "reminders"; },
    get open() { return open(); },
    get dates() { return dates(); },
    get on() { return on(); },
    get over() { return over(); },
    pick,
    menu: (t, at) => { if (on()) on.set(t.id); void Menu.popup(menuFor(deedsOf(t, ways), (work) => void act(work)), at); },
    hover: (row, id, below) => { const to = target(row, id, below); const now = over(); if (!to) return over.set(null); if (now?.id !== row || now.below !== below) over.set({ id: row, below: row.startsWith("head ") || row === "now" || below, to }); },
    leave: (row) => { if (over()?.id === row) over.set(null); },
    drop: (row, id, below) => { const to = target(row, id, below); over.set(null); if (to) void act(() => move([id], to)); },
    all: () => all.set(true),
    tidy: () => void act(() => move(late().map((t) => t.id), { day: today() })),
    get late() { return late().length > 0; },
    review: () => { open.set(null); on.set(null); review.set([]); },
    example: (text) => { typed.set(text); box?.focus(); },
  };

  // 刚做的事在下面留几秒，点一下就能撤销
  const seen = signal(untracked(last)?.n ?? 0);
  effect(() => {
    const n = last()?.n ?? 0;
    const timer = setTimeout(() => seen.set(Math.max(n, seen())), 6000);
    cleanup(() => clearTimeout(timer));
  });
  const back = () => perform(() => { seen.set(last()?.n ?? 0); glide(); return undo(); }); // 撤销以后，更前面那件不用再说一次
  // 从提醒点进来的，滚到那一件
  untracked(() => {
    const at = props.id ? rows().findIndex((r) => r.id === props.id) : -1;
    if (at > 0) setTimeout(() => list?.scrollToIndex({ index: at, viewPosition: 0.3, animated: false }), 0);
  });

  const here = { when: "always", scope: "window" } as const;
  keymap.bind("mod+n", () => box?.focus(), here);
  keymap.bind("mod+f", () => finder?.focus(), here);
  keymap.bind("mod+z", () => void back(), quiet);
  keymap.bind("shift+/", () => settings.set(true), quiet);
  keymap.bind("escape", () => {
    if (naming()) naming.set(null);
    else if (settings()) settings.set(false);
    else if (review()) review.set(null);
    else if (open()) open.set(null);
    else if (on()) on.set(null);
    else if (typed()) typed.set("");
    else word.set("");
  }, here);
  const title = () => (settings() ? say("待办设置", "To-do settings") : scope() === "all" ? say("时间轴", "Timeline") : scope() === "inbox" ? say("收件箱", "Inbox") : scope() === "reminders" ? say("提醒事项", "Reminders") : listOf(scope()));
  // 时间轴上，今天几件写在“今天”旁边，顶上不再说一遍
  const note = () => (settings() || !loaded() || scope() === "all" || !left(scope()).length ? "" : say(`还有 ${left(scope()).length} 件`, `${left(scope()).length} left`));
  /** 左边的一项；能接住拖过来的就写 `take`。 */
  const Item = (p: { to: Scope; title: string; symbol: string; take?: (id: string) => unknown }) => (
    <View onDrop={p.take ? ({ value }) => void act(() => p.take!((value as { todo: string }).todo)) : undefined} class="rounded-lg data-drag-over:opacity-60">
      <SideItem title={p.title} symbol={p.symbol} count={left(p.to).length || ""} on={!settings() && scope() === p.to} onPress={() => go(p.to)} />
    </View>
  );
  const Naming = () => <ListName value={naming()?.from ?? ""} done={(name) => void saveName(name)} />;
  const empty = (): { symbol: string; title: string; note?: string } =>
    word() ? { symbol: "magnifyingglass", title: say(`没有找到“${word()}”`, `No results for “${word()}”`) }
    : scope() === "inbox" ? { symbol: "tray", title: say("收件箱为空", "Your inbox is empty"), note: say("在其他应用中选中文字、网址或文件，然后搜索“将选中内容添加到待办”", "Select text, a link or files in any app, then search for “Add selection to To-do”") }
    : scope() === "reminders" ? { symbol: "checklist", title: say("提醒事项已全部完成", "Everything in Reminders is done") }
    : { symbol: "list.bullet", title: say("清单为空", "This list is empty"), note: say("在上方输入，或将待办拖到左侧的清单名称上", "Type above, or drag to-dos onto the list’s name on the left") };
  const wide = () => width() >= ROOM;
  const hint = () => {
    const one = said();
    if (!one) return say("输入“周五”“每天 8 点”“半小时后”，会自动设置日期", "Type “Friday”, “every day 8am” or “in 30 min” to set the date automatically");
    const when = [whenText(one), one.minutes ? lengthText(one.minutes) : ""].filter(Boolean).join(say("，", ", "));
    return one.title ? say(`${when}。按回车添加“${one.title}”`, `${when}. Press Return to add “${one.title}”`) : say(`${when}，请继续输入待办内容`, `${when}. Now type what to do`);
  };

  return (
    <View style={{ flex: 1 }} onLayout={({ bounds }) => width.set(bounds.size.width)}>
      <Desk
        sideWidth={SIDE}
        foot={<SideItem title={say("设置", "Settings")} symbol="slider.horizontal.3" on={settings()} onPress={() => settings.set(true)} />}
        side={
          <>
            <View role="tablist" style={{ gap: 2 }}>
              <Item to="all" title={say("时间轴", "Timeline")} symbol="calendar.day.timeline.left" />
              <Item to="inbox" title={say("收件箱", "Inbox")} symbol="tray" take={(id) => change(id, { day: null, repeat: "", list: "" })} />
              <If when={wanted()}><Item to="reminders" title={say("提醒事项", "Reminders")} symbol="checklist" /></If>
            </View>
            <SideHead action={<Act bare symbol="plus" title={say("新建清单", "New list")} onPress={() => naming.set({ from: "" })} />}>{say("清单", "Lists")}</SideHead>
            <Each of={lists()} key={(name) => name}>
              {(name) => <If when={naming()?.from !== name()} else={<Naming />}><Item to={`list ${name()}`} title={name()} symbol="list.bullet" take={(id) => change(id, { list: name() })} /></If>}
            </Each>
            <If when={naming()?.from === ""}><Naming /></If>
          </>
        }
      >
        <DeskBar title={title()} note={note()}>
          <If when={settings() ? "" : listOf(scope())}>
            {(name) => (
              <>
                <Act bare symbol="pencil" title={say("重命名清单", "Rename list")} onPress={() => naming.set({ from: name() })} />
                <Act bare symbol="folder.badge.minus" title={say("移除清单，保留待办", "Remove list, keep its to-dos")} onPress={() => perform(async () => { const gone = name(); go("all"); await renameList(gone, ""); })} />
              </>
            )}
          </If>
          <If when={!settings()}>
            <SearchBox handle={(node) => (finder = node)} label={say("搜索待办", "Search")} width={170} value={word()} onChange={word.set} />
            <If when={mac}><Act bare symbol="sidebar.right" title={beside() ? say("隐藏今天的日程", "Hide today’s schedule") : say("显示今天的日程", "Show today’s schedule")} on={beside()} onPress={() => perform(() => showBeside(!beside()))} /></If>
          </If>
        </DeskBar>
        <If when={!settings()} else={<Habits />}>
          <View style={{ flex: 1, flexDirection: "row" }}>
            <View style={{ flex: 1 }}>
              <If when={review()} else={<Main />}>{(skipped) => <Review all={late()} skipped={skipped()} skip={(id) => review.set([...skipped(), id])} dates={(t) => { review.set(null); ways.dates(t); show(t.id); }} end={() => review.set(null)} />}</If>
            </View>
            <If when={mac && beside() && wide()}><View style={{ borderLeftWidth: 1, borderColor: page().shore }}><Day pick={(id) => { if (open() !== id) pick(id); show(id); }} /></View></If>
          </View>
          <If when={mac && beside() && !wide()}><View style={{ position: "absolute", right: 0, top: 52, bottom: 0, width: BESIDE, boxShadow: "-10px 0 30px rgba(0, 0, 0, 0.22)" }}><Day pick={(id) => { if (open() !== id) pick(id); show(id); }} /></View></If>
        </If>
        <If when={(last()?.n ?? 0) > seen() ? last() : undefined}>
          {(one) => (
            <View style={{ position: "absolute", left: 0, right: 0, bottom: 18, alignItems: "center", pointerEvents: "box-none" }}>
              <View style={{ maxWidth: 520, height: 44, paddingLeft: 18, paddingRight: 8, gap: 12, borderRadius: 22, flexDirection: "row", alignItems: "center", backgroundColor: page().water, boxShadow: "0 8px 28px rgba(0, 0, 0, 0.24)" }}>
                <Text accessibilityLiveRegion="polite" style={{ flexShrink: 1, fontSize: 13, numberOfLines: 1, color: page().text }}>{one().text}</Text>
                <Act title={say("撤销", "Undo")} strong onPress={back} />
              </View>
            </View>
          )}
        </If>
      </Desk>
    </View>
  );

  function Main(): JSX.Element {
    return (
      <>
        <If when={scope() !== "reminders"} else={<Text style={{ paddingHorizontal: 22, paddingBottom: 10, fontSize: 12, lineHeight: 17, color: page().sub }}>{say("系统“提醒事项”中未完成的项目，在这里勾选会同步到“提醒事项”", "Incomplete items from Apple Reminders. Check one off here and it’s checked there too")}</Text>}>
          <Along group="start" nodeTop={12} node={<View style={{ width: 20, height: 20, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: accent() }}><Text style={{ fontSize: 15, lineHeight: 19, fontWeight: 600, color: inkOn(accent()) }}>+</Text></View>}>
            <Input
              ref={(node) => (box = node)}
              autoCorrect={false}
              accessibilityLabel={say("添加待办", "Add to-do")}
              placeholder={say("输入待办，例如“明天下午三点 交周报”", "To-do, such as “tomorrow 3pm send report”")}
              value={typed()}
              onChange={({ value }) => typed.set(value)}
              onSubmit={() => void put()}
              style={{ height: 44, paddingHorizontal: 14, borderRadius: 12, fontSize: 16, color: page().text, placeholderColor: page().sub, backgroundColor: page().water }}
            />
            <Text style={{ height: 30, paddingHorizontal: 14, paddingTop: 7, fontSize: 12, lineHeight: 16, numberOfLines: 1, color: said()?.day || said()?.repeat ? accent() : page().sub }}>{hint()}</Text>
          </Along>
        </If>
        <If when={wanted() && trouble()}>
          {(text) => (
            <Along group="none"><View style={{ minHeight: 36, paddingLeft: 14, gap: 8, flexDirection: "row", alignItems: "center" }}><Symbol name="exclamationmark.triangle.fill" size={12} color={accent()} /><Text style={{ flex: 1, fontSize: 13, color: page().text }}>{text()}</Text><Act title={say("重试", "Try again")} onPress={() => perform(connect)} /></View></Along>
          )}
        </If>
        <If when={scope() === "reminders" && allowed() === false} else={
          <If when={!loaded() || rows().length > 0} else={<Nothing {...empty()} />}>
            <List ref={list} each={loaded() ? rows() : []} keyExtractor={(r) => r.id} estimatedItemSize={44} style={{ flex: 1 }} footer={<Along group={rows().at(-1)?.group === "done" ? "done" : "none"}><View style={{ height: 84 }} /></Along>}>
              {(row) => <Each of={[row()]} key={(r) => `${r.kind} ${r.id}`}>{(r) => <Line row={r()} hands={hands} />}</Each>}
            </List>
          </If>
        }>
          <Nothing symbol="checklist" title={say("尚无法读取提醒事项", "Can’t see Reminders yet")} note={say("需要允许 Atlas 读写提醒事项。仅用于显示和勾选，不会更改其他内容", "Allow Atlas to use Reminders. It only shows them and checks them off")}><Act strong title={say("允许", "Allow")} onPress={() => perform(allow)} /></Nothing>
        </If>
      </>
    );
  }
}

/** 过期的一件件看：一次一件，改天、做完、放回收件箱、删掉，或者先跳过。 */
function Review(props: { all: Todo[]; skipped: string[]; skip: (id: string) => void; dates: (t: Todo) => void; end: () => void }) {
  const left = () => props.all.filter((t) => !props.skipped.includes(t.id));
  const one = () => left()[0];
  const ways = (t: Todo): { title: string; key: string; hint: string; symbol: string; run: () => unknown }[] => {
    const monday = plus(today(), ((8 - new Date(clock()).getDay()) % 7) || 7);
    return [
      { title: say("今天做", "Do today"), key: "t", hint: "T", symbol: "sun.max", run: () => move([t.id], { day: today() }) },
      { title: say("明天", "Tomorrow"), key: "m", hint: "M", symbol: "sunrise", run: () => move([t.id], { day: tomorrow() }) },
      { title: say("下周一", "Next Monday"), key: "w", hint: "W", symbol: "calendar", run: () => move([t.id], { day: monday }) },
      { title: say("不设日期", "No date"), key: "i", hint: "I", symbol: "tray", run: () => move([t.id], { day: null }) },
      { title: say("标为已完成", "Mark as done"), key: "space", hint: say("空格", "Space"), symbol: "checkmark.circle", run: () => flip(t.id) },
      { title: say("删除", "Delete"), key: "backspace", hint: "⌫", symbol: "trash", run: () => remove(t.id) },
    ];
  };
  effect(() => {
    const t = one();
    if (!t) return void setTimeout(props.end, 0);
    for (const way of ways(t)) keymap.bind(way.key, () => void perform(way.run), { when: "notEditing", scope: "window", overFocused: true });
    keymap.bind("right", () => props.skip(t.id), { when: "notEditing", scope: "window" });
  });
  return (
    <If when={one()}>
      {(t) => (
        <View style={{ flex: 1, padding: 24, alignItems: "center", justifyContent: "center" }}>
          <View style={{ width: "100%", maxWidth: 440, gap: 18 }}>
            <View style={{ gap: 8 }}>
              <Text style={{ fontSize: 13, color: page().sub }}>{say(`还有 ${left().length} 件过期待办未处理。这件已过期 ${lateDays(t().day!)} 天，原定于${dayText(t().day!)}`, `Overdue to go through: ${left().length}. This one was due ${dayText(t().day!)}, ${lateDays(t().day!)} d ago`)}</Text>
              <Text role="header" style={{ fontSize: 24, lineHeight: 32, fontWeight: 700, numberOfLines: 5, color: page().text }}>{t().title}</Text>
              <If when={t().memo && !t().memo.startsWith(t().title)}><Text style={{ fontSize: 14, lineHeight: 21, numberOfLines: 4, color: page().sub }}>{t().memo}</Text></If>
            </View>
            <View style={{ gap: 2 }}>
              <Each of={ways(t())} key={(w) => w.key}>
                {(way) => (
                  <View role="button" accessibilityLabel={way().title} onPress={() => void perform(way().run)} hoverStyle={{ backgroundColor: page().selected }} style={{ height: 40, marginHorizontal: -12, paddingHorizontal: 12, gap: 12, borderRadius: 10, flexDirection: "row", alignItems: "center" }}>
                    <View style={{ width: 20, alignItems: "center" }}><Symbol name={way().symbol} size={15} color={accent()} /></View>
                    <Text style={{ flex: 1, fontSize: 15, color: page().text }}>{way().title}</Text>
                    <Text style={{ fontSize: 12, color: page().sub }}>{way().hint}</Text>
                  </View>
                )}
              </Each>
            </View>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Act title={say("跳过", "Skip")} onPress={() => props.skip(t().id)} />
              <Act title={say("选择其他日期", "Choose another day")} onPress={() => props.dates(t())} />
              <View style={{ flex: 1 }} />
              <Act title={say("停止处理", "Stop")} onPress={props.end} />
            </View>
          </View>
        </View>
      )}
    </If>
  );
}
