import { accent, type Action, ask, Button, closePanel, colors, handleKeys, List, look, menuBar, openCommand, openWindow, perform, saveSetting, say, searchText, setChrome, setSearchText, setting, toast, tool, widget } from "atlas-sdk";
import { cleanup, effect, Scroll, signal, Text, untracked, View } from "nsh";
import { Check } from "../shared/Controls";
import "./abilities";
import { Glance } from "./Bar";
import { oftenName } from "./bits";
import { type Beside, barOf, menuOf, joinable, keyOf } from "./flow";
import { connect as connectReminders, wanted } from "../todo/remind";
import { add, agenda, allowed, calendars, china, connect, copyLink, covers, dayInfo, dayName, enter, type Event, first, hidden, join, lookAt, monthKey, needMonth, noAccess, now, remove, showCalendar, showInCalendar, soon, span, startOf, target, tick, tickOff, unwant, want } from "./live";
import { Planner } from "./Planner";
import { Prefs } from "./Prefs";
import { settle } from "./said";

function Month(props: { text?: string }) {
  // 别的工具交来的一句话，填进输入框，用户看过按回车才写进日历
  if (props.text?.trim()) setSearchText(props.text.trim().split("\n")[0]!);
  const now = new Date();
  const at = signal(new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime());
  const key = () => monthKey(at());
  effect(() => {
    china();
    const [y, m] = key().split("-").map(Number) as [number, number];
    want("month", new Date(y, m - 1, -6).getTime(), new Date(y, m, 8).getTime());
    untracked(() => needMonth(at()));
  });
  cleanup(() => unwant("month"));
  const cells = () => {
    const [y, m] = key().split("-").map(Number) as [number, number];
    const lead = (new Date(y, m - 1, 1).getDay() - (first() - 1) + 7) % 7;
    const count = new Date(y, m, 0).getDate();
    const total = Math.ceil((lead + count) / 7) * 7;
    return Array.from({ length: total }, (_, i) => { const day = i - lead + 1; return day < 1 || day > count ? null : { day, at: new Date(y, m - 1, day).getTime(), info: dayInfo(new Date(y, m - 1, day).getTime()) }; });
  };
  const on = (day: number) => agenda().filter((e) => covers(e, day));
  const move = (days: number) => { const d = new Date(at()); d.setDate(d.getDate() + days); at.set(d.getTime()); };
  const turn = (n: number) => { const d = new Date(at()); const day = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() + n); d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); at.set(d.getTime()); };
  const typed = () => settle(searchText(), { start: at(), end: at(), allDay: true, repeat: "" });
  const make = () => perform(async () => {
    const { found: _, ...one } = typed();
    await add({ ...one, title: one.title || say("新日程", "New event") });
    setSearchText("");
    toast(say(`已添加到“${target()?.title ?? "日历"}”`, `Added to ${target()?.title ?? "Calendar"}`));
  });
  handleKeys((name) => { const step: Record<string, number> = { left: -1, right: 1, up: -7, down: 7 }; if (step[name]) move(step[name]!); else if (name === "enter" && searchText().trim()) void make(); });
  cleanup(() => handleKeys(undefined));
  effect(() => {
    const today = on(at()).find((e) => e.link);
    setChrome({
      placeholder: say("输入一句话即可新建，例如“明天下午3点 评审 1小时”", "Type to add, such as “lunch with Sam tomorrow at 1pm”"),
      actions: [
        ...(searchText().trim() ? [{ title: say("添加到日历", "Add to calendar"), run: make }] : today ? [{ title: say(`加入“${today.title.slice(0, 20)}”`, `Join ${today.title.slice(0, 20)}`), run: () => { closePanel(); return enter(today); } }] : []),
        { title: say("上个月", "Previous month"), shortcut: "mod+[", run: () => turn(-1) },
        { title: say("下个月", "Next month"), shortcut: "mod+]", run: () => turn(1) },
        { title: say("回到今天", "Today"), shortcut: "mod+t", run: () => at.set(startOf(Date.now())) },
        { title: say("选择日历", "Choose calendars"), run: () => openCommand("calendars") },
      ],
    });
  });
  const small = { fontSize: 12, color: colors().sub } as const;
  const week = () => { const names = look().chinese ? ["日", "一", "二", "三", "四", "五", "六"] : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]; return names.map((_, i) => names[(i + first() - 1) % 7]!); };
  const drop = (e: Event) => perform(async () => { if ((await ask(say(`删除“${e.title}”？如为重复日程，仅删除这一次`, `Delete “${e.title}”? If it repeats, only this one is deleted`), [say("删除", "Delete"), say("取消", "Cancel")])) === 0) await remove(e); });
  return (
    <If when={allowed() !== false} else={<View style={{ padding: 20, gap: 12 }}><Text style={{ fontSize: 14, lineHeight: 21, color: colors().text }}>{noAccess().text}</Text><Button title={noAccess().button} onPress={() => void perform(noAccess().run)} /></View>}>
      <View style={{ flex: 1, flexDirection: "row" }}>
        <View style={{ width: 400, paddingLeft: 16, paddingRight: 8, paddingVertical: 12, gap: 4 }}>
          <Text style={{ fontSize: 15, fontWeight: 600, color: colors().text, paddingHorizontal: 8, paddingBottom: 4 }}>{new Date(at()).toLocaleDateString(look().chinese ? "zh-CN" : "en-US", { year: "numeric", month: "long" })}</Text>
          <View style={{ flexDirection: "row" }}><Each of={week()}>{(name) => <Text style={{ width: 53, textAlign: "center", fontSize: 11, color: colors().sub }}>{name()}</Text>}</Each></View>
          <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
            <Each of={cells()}>
              {(cell) => (
                <If when={cell()} else={<View style={{ width: 53, height: 50 }} />}>
                  {(c) => (
                    <View role="button" accessibilityLabel={[new Date(c().at).toLocaleDateString(), c().info?.full, c().info?.term, c().info?.off === true ? say("放假", "Day off") : c().info?.off === false ? say("调休上班", "Work day") : "", on(c().at).length ? say(`${on(c().at).length} 项日程`, `${on(c().at).length} events`) : ""].filter(Boolean).join(" ")} onPress={() => at.set(c().at)}
                      style={{ width: 53, height: 50, alignItems: "center", justifyContent: "center", borderRadius: 8, backgroundColor: c().at === at() ? colors().selected : "transparent" }}>
                      <Text style={{ fontSize: 15, fontWeight: c().at === startOf(Date.now()) ? 700 : 400, color: c().at === startOf(Date.now()) ? accent() : colors().text }}>{String(c().day)}</Text>
                      <Text style={{ fontSize: 10, color: colors().sub, numberOfLines: 1 }}>{`${c().info?.off === true ? "休 " : c().info?.off === false ? "班 " : ""}${c().info?.term ?? c().info?.moon ?? ""}`}</Text>
                      <View style={{ height: 4, marginTop: 1, flexDirection: "row", gap: 2 }}><Each of={[...new Set(on(c().at).map((e) => e.color))].slice(0, 4)}>{(color) => <View style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: color() }} />}</Each></View>
                    </View>
                  )}
                </If>
              )}
            </Each>
          </View>
        </View>
        <Scroll style={{ flex: 1 }}>
          <View style={{ padding: 16, gap: 14 }}>
            <If when={searchText().trim()}>
              <View style={{ gap: 3 }}>
                <Text style={{ fontSize: 14, fontWeight: 600, color: colors().text }}>{typed().title || say("新日程", "New event")}</Text>
                <Text style={small}>{[typed().found ? `${dayName(typed().start)} ${span(typed())}` : say(`${dayName(at())} 全天，未识别到时间`, `${dayName(at())}, all day. No time recognized`), typed().repeat ? oftenName(typed().repeat) : ""].filter(Boolean).join(say("，", ", "))}</Text>
                <Text style={small}>{say("按回车添加到日历", "Press Return to add")}</Text>
              </View>
            </If>
            <View style={{ gap: 2 }}>
              <Text style={{ fontSize: 14, fontWeight: 600, color: colors().text }}>{dayName(at())}</Text>
              <If when={dayInfo(at())?.full}>{(full) => <Text style={small}>{[full(), dayInfo(at())?.term, dayInfo(at())?.holiday].filter(Boolean).join("  ")}</Text>}</If>
            </View>
            <Each of={on(at())} key={(e) => `${e.id} ${e.start}`}>
              {(e) => (
                <View style={{ flexDirection: "row", gap: 10 }}>
                  <View style={{ width: 8, height: 8, borderRadius: 4, marginTop: 6, backgroundColor: e().color }} />
                  <View style={{ flex: 1, gap: 3 }}>
                    <Text style={{ fontSize: 14, lineHeight: 20, color: colors().text }}>{e().title}</Text>
                    <Text style={small}>{[span(e()), e().place.startsWith("http") ? "" : e().place].filter(Boolean).join("  ")}</Text>
                    <View style={{ flexDirection: "row", gap: 6, paddingTop: 3 }}>
                      <If when={e().link}><Button title={say("加入", "Join")} onPress={() => { closePanel(); void perform(() => enter(e())); }} /></If>
                      <If when={e().done === undefined} else={<Button title={e().done ? say("标为未完成", "Mark as not done") : say("标为完成", "Mark as done")} onPress={() => void perform(() => tickOff(e()))} />}>
                        <Button title={say("在日历中显示", "Show in Calendar")} onPress={() => { closePanel(); void perform(() => showInCalendar(e())); }} />
                        <If when={e().writable}><Button title={say("删除", "Delete")} onPress={() => void drop(e())} /></If>
                      </If>
                    </View>
                  </View>
                </View>
              )}
            </Each>
            <If when={!on(at()).length}><Text style={small}>{say("没有日程", "No events")}</Text></If>
          </View>
        </Scroll>
      </View>
    </If>
  );
}
function Calendars() {
  setChrome({ search: false, title: say("选择日历", "Choose calendars") });
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ padding: 20, gap: 10 }}>
        <Each of={calendars()} key={(c) => c.id}>
          {(c) => <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}><View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: c().color }} /><Check on={!hidden().includes(c().id)} label={`${c().title}  ${c().account}`} onChange={(on) => void showCalendar(c().id, on)} /></View>}
        </Each>
        <If when={allowed() === false}><Text style={{ fontSize: 13, lineHeight: 20, color: colors().text }}>{noAccess().text}</Text><Button title={noAccess().button} onPress={() => void perform(noAccess().run)} /></If>
        <If when={allowed() && !calendars().length}><Text style={{ fontSize: 13, color: colors().sub }}>{say("系统中还没有日历", "No calendars yet")}</Text></If>
      </View>
    </Scroll>
  );
}
/** `which` 是能进的会不止一场，只列这几场让用户选。 */
function Coming(props: { which?: boolean }) {
  const all = () => (props.which ? joinable(soon(), now()) : soon());
  const actions = (e: Event): Action[] => [...(e.link ? [{ title: say("加入", "Join"), run: () => { closePanel(); return enter(e); } }] : []), { title: say("在周视图中显示", "Show in week view"), run: () => { closePanel(); lookAt(e); } }, { title: say("在日历中显示", "Show in Calendar"), run: () => { closePanel(); return showInCalendar(e); } }];
  return (
    <List
      items={all().filter((e) => e.title.toLowerCase().includes(searchText().trim().toLowerCase()))}
      id={keyOf}
      title={(e) => e.title}
      detail={(e) => `${dayName(e.start)} ${span(e)}`}
      selectFirst={searchText() !== ""}
      placeholder={props.which ? say("有多场会议可以加入，请选择一场", "More than one meeting is open. Choose one") : say("搜索日程", "Search events")}
      empty={allowed() === false ? noAccess().text : say("一周内没有日程", "No events in the next week")}
      actions={actions}
      always={[...(allowed() === false ? [{ title: noAccess().button, run: () => noAccess().run() }] : []), { title: say("查看整月", "Month view"), run: () => openCommand("month") }]}
    />
  );
}
/** 菜单栏的图标。字变了才换，不用每次都画。 */
function bar(): void {
  let shown = "";
  effect(() => {
    if (!menuBar.on()) return void (shown = "");
    const next = barOf(soon(), now(), { how: setting<Beside>("beside") ?? "next", plain: setting("plain") === true, allowed: allowed() !== false });
    if (JSON.stringify(next) === shown) return;
    shown = JSON.stringify(next);
    menuBar.set(next);
  });
  effect(() => { if (menuBar.on()) menuBar.menu(menuOf(soon(), now(), setting("plain") === true)); });
  menuBar.panel(() => <Glance />, { width: 320 });
  menuBar.onMiddle(() => join());
  menuBar.onItem((id) => {
    if (id.startsWith("join ")) return join(id.slice(5));
    if (id.startsWith("copy ")) return copyLink(soon().find((e) => keyOf(e) === id.slice(5)) ?? {});
    if (id === "new") return openWindow("desk", { id: "new" });
    if (id === "plain") return saveSetting("plain", setting("plain") !== true);
  });
}
widget.onPick((id) => { const e = soon().find((one) => keyOf(one) === id); return e?.link ? enter(e) : openCommand("desk", e ? { id: `event ${id}` } : {}); });
tool({
  desk: { window: { title: () => say("日历", "Calendar"), width: 1120, height: 760, minWidth: 780, minHeight: 480, view: (input) => <Planner id={input.id} /> } },
  month: { view: (input) => <Month text={input.text} /> },
  soon: { view: (input) => <Coming which={input.id === "join"} /> },
  join: { run: (input) => join(input.id) },
  calendars: { view: () => <Calendars /> },
  // 清单里没有，只从设置进来
  settings: { window: { title: () => say("日历设置", "Calendar settings"), width: 720, height: 720, minWidth: 600, minHeight: 460, view: () => <Prefs /> } },
}, () => {
  void connect();
  if (wanted()) void connectReminders().catch((error: unknown) => console.warn(String(error)));
  bar();
  setInterval(tick, 15_000);
}, undefined, () => openWindow("settings"));
