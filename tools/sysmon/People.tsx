// 监控台左边：谁在用。指着曲线上过去的某一刻时，换成那时记下的；另一页翻看今天出过的事。
import { accent, fade, page, perform, say, SearchBox, Segments, Symbol } from "atlas-sdk";
import { computed, effect, Image, type InputRef, keymap, reduceMotion, Scroll, type ScrollRef, signal, Text, untracked, View, type ViewRef } from "nsh";
import { Menu } from "nsh/desktop";
import { sizeText } from "../shared/units";
import { amount, during, faces, type Incident, incidents, titleOf } from "./incidents";
import { busiest, type Endings, endTitle, type Process, reveal, type Row, single, sorted, type Target } from "./processes";
import { icons } from "./sampler";
import { isSlow, slowDown, speedUp } from "./slow";
import { lasting } from "./verdict";

const ROW = 36;
const PART = 30;
const two = (at: number) => new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
type By = "cpu" | "memory";
type Line = { id: string; row: Row; part?: Process };

export function People(props: { ending: Endings; /** 指针停在过去的哪一刻，没指着是 `null`。 */ moment: number | null; past: boolean; turn: (past: boolean) => void; picked: number | null; network: (app: string) => void }) {
  const { all, problem } = busiest();
  const by = signal<By>("cpu");
  const words = signal("");
  const open = signal<string[]>([]);
  /** 按过方向键或点过才有，打开时没有。 */
  const chosen = signal<string | null>(null);
  const inside = signal(false);
  let box: InputRef | undefined;
  let scroll: ScrollRef | undefined;
  let list: ViewRef | undefined;
  let height = 300;
  let top = 0;
  /** 鼠标在上面、选着一行、正在问时，顺序不变：不能刚要点，那一行就换成了别人。 */
  let order: string[] = [];
  const found = computed(() => {
    const text = words().trim().toLowerCase();
    const fresh = sorted(all() ?? [], by() === "memory").filter((row) => !text || [row, ...row.parts].some((one) => one.name.toLowerCase().includes(text)));
    if (inside() || chosen() !== null || props.ending.now()) {
      const place = new Map(order.map((id, i) => [id, i]));
      return fresh.sort((a, b) => (place.get(a.id) ?? 1e6) - (place.get(b.id) ?? 1e6)).slice(0, 40);
    }
    return fresh.slice(0, 40);
  });
  effect(() => {
    const next = found().map((row) => row.id);
    // 名次变了，行滑到新的位置
    if (order.length && next.join() !== order.join() && !untracked(reduceMotion)) list?.animateLayout({ type: "easeInEaseOut", duration: 200 });
    order = next;
  });
  const lines = computed(() => found().flatMap((row): Line[] => [{ id: row.id, row }, ...(row.count > 1 && open().includes(row.id) ? sorted(row.parts, by() === "memory").map((part) => ({ id: `${row.id}/${part.pid} ${part.started}`, row, part })) : [])]));
  const most = computed(() => Math.max(by() === "cpu" ? 100 : 1, ...found().map((row) => row[by()])));
  const live = () => !props.past && props.moment === null;

  const show = (id: string) => {
    let y = 6;
    for (const line of lines()) {
      const tall = line.part ? PART : ROW;
      if (line.id === id) {
        if (y < top) scroll?.scrollTo({ y: Math.max(0, y - 6), animated: false });
        else if (y + tall > top + height) scroll?.scrollTo({ y: y + tall - height + 6, animated: false });
        return;
      }
      y += tall;
    }
  };
  const step = (n: number) => {
    if (!live() || !lines().length) return;
    const at = lines().findIndex((line) => line.id === chosen());
    const next = lines()[at < 0 ? 0 : Math.min(lines().length - 1, Math.max(0, at + n))]!.id;
    chosen.set(next);
    show(next);
  };
  const now = () => lines().find((line) => line.id === chosen());
  const toggle = (id: string, on = !open().includes(id)) => open.update((ids) => (on ? [...ids.filter((one) => one !== id), id] : ids.filter((one) => one !== id)));
  const target = (line: Line): Target => (line.part ? single(line.part) : line.row);
  const mine = (line: Line) => (line.part ?? line.row).mine;
  const here = { when: "always", scope: "window" } as const;
  const loose = { when: "notEditing", scope: "window" } as const;
  keymap.bind("down", () => step(1), here);
  keymap.bind("up", () => step(-1), here);
  keymap.bind("right", () => { const line = now(); if (line && !line.part && line.row.count > 1) toggle(line.row.id, true); }, loose);
  keymap.bind("left", () => { const line = now(); if (line) { toggle(line.row.id, false); chosen.set(line.row.id); } }, loose);
  keymap.bind("mod+backspace", () => { const line = now(); if (line && live() && mine(line)) props.ending.ask(target(line)); }, here);
  keymap.bind("mod+f", () => { props.turn(false); box?.focus(); }, here);
  keymap.bind("mod+s", () => by.set(by() === "cpu" ? "memory" : "cpu"), here);

  const menu = (line: Line, at: { x: number; y: number }) => {
    const one = target(line);
    chosen.set(line.id);
    void Menu.popup([
      ...(mine(line) ? [
        { label: endTitle(one), symbol: "xmark.circle", onSelect: () => props.ending.ask(one) },
        { label: say("强制结束", "Force quit"), symbol: "bolt.circle", onSelect: () => props.ending.force(one) },
        ...(line.part ? [] : [isSlow(line.row.id)
          ? { label: say("恢复正常速度", "Restore normal speed"), symbol: "hare", onSelect: () => void perform(() => speedUp(line.row.id)) }
          : { label: say("放慢", "Slow down"), symbol: "tortoise", onSelect: () => void perform(() => slowDown(line.row)) }]),
        { type: "separator" as const },
      ] : []),
      { label: say("在访达中显示", "Show in Finder"), symbol: "folder", onSelect: () => void perform(() => reveal(one)) },
      { label: say("查看网络用量", "Show network use"), symbol: "network", onSelect: () => props.network(line.row.name) },
    ], at);
  };
  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <View style={{ height: 44, paddingLeft: 20, paddingRight: 14, gap: 10, flexDirection: "row", alignItems: "center" }}>
        <Segments label={say("当前或历史", "Current or history")} value={props.past ? "past" : "now"} options={[{ value: "now", title: say("占用排行", "Top apps") }, { value: "past", title: incidents().length ? say(`历史记录 ${incidents().length}`, `History ${incidents().length}`) : say("历史记录", "History") }]} onChange={(next) => props.turn(next === "past")} />
        <View style={{ flex: 1 }} />
        <If when={!props.past}>
          <SearchBox label={say("查找", "Find")} value={words()} onChange={(text) => { words.set(text); chosen.set(null); }} width={112} handle={(input) => (box = input)} />
          <Segments label={say("排序方式", "Sort by")} value={by()} options={[{ value: "cpu", title: say("处理器", "CPU") }, { value: "memory", title: say("内存", "Memory") }]} onChange={by.set} />
        </If>
      </View>
      <If when={props.past}><Past picked={props.picked} /></If>
      <If when={!props.past && props.moment !== null}><Then at={props.moment ?? 0} /></If>
      <If when={live()}>
        <Scroll ref={(node) => (scroll = node)} onLayout={({ bounds }) => void (height = bounds.size.height)} onScroll={(e) => void (top = e.offset.y)} style={{ flex: 1 }}>
          <If when={lines().length} else={<Text style={{ padding: 28, fontSize: 13, lineHeight: 19, textAlign: "center", color: page().sub }}>{all() ? say("没有找到", "Nothing found") : problem() ? say(`无法获取程序列表：${problem()}`, `Couldn’t list programs: ${problem()}`) : say("正在读取…", "Reading…")}</Text>}>
            <View ref={(node) => (list = node)} role="list" onMouseEnter={() => inside.set(true)} onMouseLeave={() => inside.set(false)} style={{ paddingHorizontal: 10, paddingVertical: 6 }}>
              <Each of={lines()} key={(line) => line.id}>
                {(line) => <Person line={line()} by={by()} most={most()} on={chosen() === line().id} open={open().includes(line().row.id)} press={() => { if (!line().part && line().row.count > 1) toggle(line().row.id); }} end={mine(line()) ? () => props.ending.ask(target(line())) : undefined} menu={(at) => menu(line(), at)} />}
              </Each>
            </View>
          </If>
        </Scroll>
      </If>
      <View style={{ height: 32, paddingHorizontal: 20, justifyContent: "center", borderTopWidth: 1, borderColor: page().shore }}>
        <Text style={{ fontSize: 11, numberOfLines: 1, color: page().sub }}>
          {props.past ? say("仅记录应用名和数值，保留 24 小时", "Only app names and numbers, kept for 24 hours")
            : !live() ? say("鼠标移出曲线后返回当前状态", "Move off the chart to return to now")
            : say("100% 表示占满一个核心　　↑↓ 选择　　⌘⌫ 结束　　⌘F 查找", "100% is one full core    ↑↓ select    ⌘⌫ end    ⌘F find")}
        </Text>
      </View>
    </View>
  );
}

function Person(props: { line: Line; by: By; most: number; on: boolean; open: boolean; press: () => void; end?: () => void; menu: (at: { x: number; y: number }) => void }) {
  const one = () => props.line.part ?? props.line.row;
  const part = () => props.line.part !== undefined;
  const many = () => !part() && props.line.row.count > 1;
  const number = (by: By) => (by === "cpu" ? `${one().cpu < 9.95 ? one().cpu.toFixed(1) : Math.round(one().cpu)}%` : sizeText(one().memory, 1024));
  const Number = (inner: { by: By }) => <Text style={{ width: inner.by === "cpu" ? 50 : 62, fontSize: 12, textAlign: "right", numberOfLines: 1, fontVariant: ["tabular-nums"], fontWeight: props.by === inner.by ? 600 : 400, color: props.by === inner.by ? page().text : page().sub }}>{number(inner.by)}</Text>;
  return (
    <View
      class="group" onContextMenu={(e) => props.menu(e.pagePosition)} hoverStyle={{ backgroundColor: fade(page().text, 0.06) }}
      style={{ height: part() ? PART : ROW, paddingLeft: part() ? 44 : 6, paddingRight: 6, gap: 8, borderRadius: 9, flexDirection: "row", alignItems: "center", backgroundColor: props.on ? fade(accent(), 0.18) : "transparent" }}
    >
      <View
        role={many() ? "button" : undefined} accessibilityLabel={many() ? say(`${one().name}，${props.line.row.count} 个进程`, `${one().name}, ${props.line.row.count} processes`) : undefined} accessibilityState={many() ? { expanded: props.open } : undefined}
        onPress={many() ? props.press : undefined} style={{ flex: 1, minWidth: 0, height: "100%", gap: 8, flexDirection: "row", alignItems: "center" }}
      >
        <If when={!part()}>
          <View style={{ width: 10, alignItems: "center" }}><If when={many()}><Symbol name={props.open ? "chevron.down" : "chevron.right"} size={8} /></If></View>
          <Icon of={props.line.row} />
        </If>
        <Text style={{ flexShrink: 1, fontSize: part() ? 12 : 13, numberOfLines: 1, color: page().text }}>{one().name}</Text>
        <If when={!part() && isSlow(props.line.row.id)}><Symbol name="tortoise" size={11} /></If>
        <Text style={{ flexShrink: 0, fontSize: 11, color: page().sub }}>{many() ? String(props.line.row.count) : ""}</Text>
      </View>
      <View style={{ width: 84, height: 5, borderRadius: 2.5, overflow: "hidden", backgroundColor: fade(page().text, 0.08) }}>
        <View style={{ height: 5, width: `${Math.min(100, (100 * one()[props.by]) / props.most)}%`, borderRadius: 2.5, backgroundColor: accent() }} />
      </View>
      <Number by="cpu" />
      <Number by="memory" />
      <View style={{ width: 26 }}>
        <If when={props.end}>
          {(end) => (
            // 不用 `Act bare`：在真的 Mac 上，点在系统符号正中会被那个原生控件接走，按钮收不到
            <View role="button" accessibilityLabel={endTitle(props.line.part ? single(props.line.part) : props.line.row)} onPress={() => end()()} hoverStyle={{ backgroundColor: page().shore }} activeStyle={{ opacity: 0.65 }} style={{ width: 26, height: 26, borderRadius: 13, alignItems: "center", justifyContent: "center", pointerEvents: "box-only" }}>
              <Symbol name="xmark.circle" size={13} color={page().text} />
            </View>
          )}
        </If>
      </View>
    </View>
  );
}
export function Icon(props: { of: Row }) {
  return (
    <View style={{ width: 20, height: 20, alignItems: "center", justifyContent: "center" }}>
      <If when={props.of.icon} else={<Symbol name="gearshape" size={15} />}><Image src={props.of.icon} style={{ width: 20, height: 20 }} /></If>
    </View>
  );
}
/** 出过事的应用，图标存着。 */
export function Face(props: { icon: string; size: number }) {
  const src = () => icons()[props.icon] ?? faces()[props.icon];
  return (
    <View style={{ width: props.size, height: props.size, alignItems: "center", justifyContent: "center" }}>
      <If when={src()} else={<Symbol name="gearshape" size={props.size * 0.75} />}>{(one) => <Image src={one()} style={{ width: props.size, height: props.size }} />}</If>
    </View>
  );
}

/** 指着过去的一刻：那时记下的，没记到就直说。 */
function Then(props: { at: number }) {
  const one = () => during(incidents(), props.at);
  return (
    <View style={{ flex: 1, paddingHorizontal: 20, paddingTop: 8, gap: 10 }}>
      <Text role="header" style={{ fontSize: 15, fontWeight: 600, fontVariant: ["tabular-nums"], color: page().text }}>{say(`${two(props.at)} 的情况`, `At ${two(props.at)}`)}</Text>
      <If when={one()?.who.length ? one() : null} else={<Text style={{ fontSize: 13, lineHeight: 19, color: page().sub }}>{say("当时没有记录相关应用。超出限值十秒以上才会记录。", "No apps were recorded then. That happens only after ten seconds over a limit.")}</Text>}>
        {(found) => <View style={{ gap: 4 }}><Text style={{ marginBottom: 4, fontSize: 13, color: page().sub }}>{titleOf(found())}</Text><Names of={found()} /></View>}
      </If>
    </View>
  );
}
function Names(props: { of: Incident }) {
  return (
    <Each of={props.of.who} key={(who) => who.name}>
      {(who) => (
        <View style={{ height: 30, gap: 9, flexDirection: "row", alignItems: "center" }}>
          <Face icon={who().icon} size={20} />
          <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: page().text }}>{who().name}</Text>
          <Text style={{ flexShrink: 0, fontSize: 12, fontVariant: ["tabular-nums"], color: page().sub }}>{amount(props.of.cause, who())}</Text>
        </View>
      )}
    </Each>
  );
}

/** 今天出过的事，新的在前。左边一条时间线，粗的一段是那件事有多久。 */
function Past(props: { picked: number | null }) {
  const long = (one: Incident) => (one.until ? lasting(one.until - one.at).replace(/^，已经 |^ for /, "") || say("不到一分钟", "under a minute") : say("仍在持续", "ongoing"));
  return (
    <Scroll style={{ flex: 1 }}>
      <If when={incidents().length} else={
        <View style={{ padding: 32, gap: 6, alignItems: "center" }}>
          <Text style={{ fontSize: 15, fontWeight: 600, color: page().text }}>{say("过去 24 小时一切平稳", "All quiet for the past 24 hours")}</Text>
          <Text style={{ maxWidth: 330, fontSize: 13, lineHeight: 19, textAlign: "center", color: page().sub }}>{say("处理器、内存、温度或磁盘超出限值时，相关应用会记录在这里", "When CPU, memory, temperature or disk space passes its limit, the apps responsible are recorded here")}</Text>
        </View>
      }>
        <View role="list" style={{ paddingLeft: 20, paddingRight: 20, paddingVertical: 8 }}>
          <Each of={incidents()} key={(one) => `${one.at} ${one.cause}`}>
            {(one) => (
              <View style={{ gap: 14, flexDirection: "row" }}>
                <Text style={{ width: 40, paddingTop: 10, fontSize: 13, fontVariant: ["tabular-nums"], fontWeight: 600, color: page().text }}>{two(one().at)}</Text>
                <View style={{ width: 3, marginVertical: 5, borderRadius: 1.5, backgroundColor: one().until ? fade(page().text, 0.18) : accent() }} />
                <View style={{ flex: 1, paddingHorizontal: 8, paddingVertical: 9, gap: 3, borderRadius: 9, backgroundColor: props.picked === one().at ? fade(accent(), 0.14) : "transparent" }}>
                  <View style={{ gap: 8, flexDirection: "row", alignItems: "baseline" }}>
                    <Text style={{ flexShrink: 1, fontSize: 13, fontWeight: 600, numberOfLines: 1, color: page().text }}>{titleOf(one())}</Text>
                    <Text style={{ fontSize: 12, color: page().sub }}>{long(one())}</Text>
                  </View>
                  <If when={one().who.length} else={<Text style={{ fontSize: 12, color: page().sub }}>{one().until ? say("持续时间太短，未能记录应用", "Too brief to record an app") : say("正在查找相关应用…", "Finding the app…")}</Text>}><Names of={one()} /></If>
                </View>
              </View>
            )}
          </Each>
        </View>
      </If>
    </Scroll>
  );
}
