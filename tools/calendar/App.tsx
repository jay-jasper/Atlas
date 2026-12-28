import { type Action, activity, ask, Button, closePanel, colors, handleKeys, List, look, notify, openCommand, program, type Running, say, searchText, setChrome, setSearchText, setting, toast, tool, widget } from "atlas-sdk";
import { cleanup, effect, resource, Scroll, signal, Text, untracked, View } from "nsh";
import { Check } from "../shared/Controls";
import { saved } from "../shared/saved";

interface Event {
  id: string;
  title: string;
  start: number;
  end: number;
  allDay: boolean;
  calendar: string;
  color: string;
  place: string;
  /** 会议链接。 */
  link?: string;
}
interface Calendar {
  id: string;
  title: string;
  account: string;
  color: string;
  writable: boolean;
  default: boolean;
}
interface Day {
  day: number;
  /** 农历，节日优先。 */
  moon?: string;
  full?: string;
  term?: string;
  /** 放假是 `true`，调休上班是 `false`。 */
  off?: boolean;
  holiday?: string;
}
interface Read {
  title: string;
  said: string;
  start: number;
  end: number;
  allDay: boolean;
}
type Message = { allowed?: boolean; asked?: boolean; calendars?: Calendar[]; events?: Event[]; soon?: Event[]; month?: string; days?: Day[]; first?: number; made?: string; in?: string; failed?: string; press?: boolean };
const hidden = saved<string[]>("hidden", []);
const allowed = signal<boolean | null>(null);
const asked = signal(false);
const calendars = signal<Calendar[]>([]);
const events = signal<Event[]>([]);
const soon = signal<Event[]>([]);
const months = signal<Record<string, Day[]>>({});
const first = signal(1);
let helper: Promise<Running> | undefined;
let told = "";
const connect = () =>
  (helper ??= program.start<Message>("calendar", ["stay"], {
    message(m) {
      if (m.allowed !== undefined) { allowed.set(m.allowed); asked.set(m.asked ?? true); if (m.allowed) void hidden.ready.then(() => send({ hidden: hidden() })); show(); }
      if (m.calendars) calendars.set(m.calendars);
      if (m.events) events.set(m.events);
      if (m.soon) { soon.set(m.soon); show(); }
      if (m.month) { months.set({ ...months(), [m.month]: m.days! }); first.set(m.first ?? 1); }
      if (m.made) toast(say(`加进“${m.in}”了`, `Added to ${m.in}`));
      if (m.failed) toast(m.failed, true);
      if (m.press) void join();
    },
    end: () => { helper = undefined; },
    keep: true,
  }));
const send = async (message: object) => (await connect()).send(message);
const open = (link: string) => program.json("calendar", ["open", link]);
const two = (n: number) => String(n).padStart(2, "0");
const clock = (at: number) => { const d = new Date(at); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
const startOf = (at: number) => new Date(at).setHours(0, 0, 0, 0);
const dayName = (at: number) => {
  const n = Math.round((startOf(at) - startOf(Date.now())) / 86_400_000);
  return n === 0 ? say("今天", "Today") : n === 1 ? say("明天", "Tomorrow") : new Date(at).toLocaleDateString(look().chinese ? "zh-CN" : "en-US", { month: "long", day: "numeric", weekday: "short" });
};
const span = (e: { start: number; end: number; allDay: boolean }) => (e.allDay ? say("全天", "All day") : `${clock(e.start)}–${clock(e.end)}`);
const away = (at: number) => { const n = Math.ceil((at - Date.now()) / 60_000); return n <= 0 ? say("开始了", "Started") : n < 60 ? say(`${n} 分钟后`, `in ${n} min`) : n < 1440 ? say(`${Math.floor(n / 60)} 小时后`, `in ${Math.floor(n / 60)} h`) : dayName(at); };
/** 下一场；刚开始十分钟内的也算。 */
const next = () => soon().find((e) => !e.allDay && e.start > Date.now() - 600_000);
async function join(): Promise<void> {
  const e = next();
  if (!e) return toast(say("一周内没有日程", "Nothing in the next week"));
  if (e.link) { closePanel(); await open(e.link); } else await openCommand("month");
}
function show(): void {
  const rows = soon().filter((e) => e.end > Date.now());
  widget.set({ rows: rows.slice(0, 5).map((e) => ({ id: e.link ? `link ${e.link}` : "", title: e.title, note: e.allDay ? dayName(e.start) : away(e.start), color: e.color })), empty: allowed() === false ? say("打开日历，允许 Atlas 读取", "Open Calendar to let Atlas read it") : say("一周内没有日程", "Nothing in the next week") });
}
/** 每 15 秒看一次：快到了就提醒，并且让岛倒着数。 */
function tick(): void {
  const e = next();
  const lead = Number(setting("lead") ?? 5) * 60_000;
  if (e && e.start - Date.now() < 900_000) activity.set({ id: "next", title: e.title, until: e.start, note: e.link ? say("点一下入会", "Click to join") : e.place, command: "join" });
  else activity.end("next");
  const key = e ? `${e.id} ${e.start}` : "";
  if (e && lead > 0 && key !== told && e.start - Date.now() <= lead && e.start > Date.now() - 60_000) {
    told = key;
    void notify({ id: "next", title: e.title, body: `${away(e.start)}  ${e.link ? say("点一下入会", "Click to join") : e.place}`, command: "join" });
  }
  show();
}
function Month() {
  const now = new Date();
  const at = signal(new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime());
  const key = () => { const d = new Date(at()); return `${d.getFullYear()}-${two(d.getMonth() + 1)}`; };
  const china = () => setting<string>("china") !== "off" && (setting<string>("china") === "on" || look().chinese);
  untracked(() => { if (!allowed()) void send({ ask: true }); });
  effect(() => {
    const [y, m] = key().split("-").map(Number) as [number, number];
    void send({ from: new Date(y, m - 1, -6).getTime(), to: new Date(y, m, 8).getTime() });
    if (!untracked(() => months()[key()])) void send({ month: key(), y, m, china: china() });
  });
  const cells = () => {
    const [y, m] = key().split("-").map(Number) as [number, number];
    const lead = (new Date(y, m - 1, 1).getDay() - (first() - 1) + 7) % 7;
    const count = new Date(y, m, 0).getDate();
    const total = Math.ceil((lead + count) / 7) * 7;
    return Array.from({ length: total }, (_, i) => { const day = i - lead + 1; return day < 1 || day > count ? null : { day, at: new Date(y, m - 1, day).getTime(), info: months()[key()]?.[day - 1] }; });
  };
  const on = (day: number) => { const end = new Date(day).setHours(24, 0, 0, 0); return events().filter((e) => e.start < end && (e.end > day || (e.allDay && e.end >= day))); };
  const move = (days: number) => { const d = new Date(at()); d.setDate(d.getDate() + days); at.set(d.getTime()); };
  const turn = (n: number) => { const d = new Date(at()); const day = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() + n); d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); at.set(d.getTime()); };
  const typed = resource(async () => { const text = searchText().trim(); return text ? await program.json<Read | null>("calendar", ["read"], { input: text }) : null; });
  const make = async () => {
    const text = searchText().trim();
    const got = typed() ?? { title: text, start: at(), end: at(), allDay: true };
    setSearchText("");
    await send({ create: { ...got, title: got.title || say("新日程", "New event") } });
  };
  handleKeys((name) => { const step: Record<string, number> = { left: -1, right: 1, up: -7, down: 7 }; if (step[name]) move(step[name]!); else if (name === "enter" && searchText().trim()) void make(); });
  cleanup(() => handleKeys(undefined));
  effect(() => {
    const today = on(at()).find((e) => e.link);
    setChrome({
      placeholder: say("写一句就能新建，例如：明天下午3点 评审 1小时", "Type to add, for example: lunch with Sam tomorrow at 1pm"),
      actions: [
        ...(searchText().trim() ? [{ title: say("加进日历", "Add to calendar"), run: make }] : today ? [{ title: say(`加入“${today.title.slice(0, 20)}”`, `Join ${today.title.slice(0, 20)}`), run: () => { closePanel(); return open(today.link!); } }] : []),
        { title: say("上个月", "Previous month"), shortcut: "mod+[", run: () => turn(-1) },
        { title: say("下个月", "Next month"), shortcut: "mod+]", run: () => turn(1) },
        { title: say("回到今天", "Today"), shortcut: "mod+t", run: () => at.set(startOf(Date.now())) },
        { title: say("选日历", "Choose calendars"), run: () => openCommand("calendars") },
      ],
    });
  });
  const small = { fontSize: 12, color: colors().sub } as const;
  const week = () => { const names = look().chinese ? ["日", "一", "二", "三", "四", "五", "六"] : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]; return names.map((_, i) => names[(i + first() - 1) % 7]!); };
  const drop = async (e: Event) => { if ((await ask(say(`删除“${e.title}”？重复的只删这一次`, `Delete “${e.title}”? Only this one if it repeats`), [say("删除", "Delete"), say("取消", "Cancel")])) === 0) await send({ remove: e.id }); };
  return (
    <If when={allowed() !== false} else={<View style={{ padding: 20, gap: 12 }}><Text style={{ fontSize: 14, lineHeight: 21, color: colors().text }}>{asked() ? say("系统没让 Atlas 读日历。到“系统设置 › 隐私与安全性 › 日历”里打开，再回来", "macOS isn’t letting Atlas read your calendars. Turn it on in System Settings › Privacy & Security › Calendars, then come back") : say("系统会问要不要让 Atlas 读日历", "macOS will ask whether Atlas can read your calendars")}</Text><Button title={asked() ? say("去系统设置", "Open System Settings") : say("允许", "Allow")} onPress={() => void (asked() ? open("x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_Calendars") : send({ ask: true }))} /></View>}>
      <View style={{ flex: 1, flexDirection: "row" }}>
        <View style={{ width: 400, paddingLeft: 16, paddingRight: 8, paddingVertical: 12, gap: 4 }}>
          <Text style={{ fontSize: 15, fontWeight: 600, color: colors().text, paddingHorizontal: 8, paddingBottom: 4 }}>{new Date(at()).toLocaleDateString(look().chinese ? "zh-CN" : "en-US", { year: "numeric", month: "long" })}</Text>
          <View style={{ flexDirection: "row" }}><Each of={week()}>{(name) => <Text style={{ width: 53, textAlign: "center", fontSize: 11, color: colors().sub }}>{name()}</Text>}</Each></View>
          <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
            <Each of={cells()}>
              {(cell) => (
                <If when={cell()} else={<View style={{ width: 53, height: 50 }} />}>
                  {(c) => (
                    <View role="button" accessibilityLabel={[new Date(c().at).toLocaleDateString(), c().info?.full, c().info?.term, c().info?.off === true ? say("放假", "Day off") : c().info?.off === false ? say("调休上班", "Work day") : "", on(c().at).length ? say(`${on(c().at).length} 件事`, `${on(c().at).length} events`) : ""].filter(Boolean).join(" ")} onPress={() => at.set(c().at)}
                      style={{ width: 53, height: 50, alignItems: "center", justifyContent: "center", borderRadius: 8, backgroundColor: c().at === at() ? colors().selected : "transparent" }}>
                      <Text style={{ fontSize: 15, fontWeight: c().at === startOf(Date.now()) ? 700 : 400, color: c().at === startOf(Date.now()) ? "#e5484d" : colors().text }}>{String(c().day)}</Text>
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
                <Text style={{ fontSize: 14, fontWeight: 600, color: colors().text }}>{(typed() ? typed()!.title : searchText().trim()) || say("新日程", "New event")}</Text>
                <Text style={small}>{typed() ? `${dayName(typed()!.start)} ${span(typed()!)}` : say(`${dayName(at())} 全天，没认出时间`, `${dayName(at())}, all day. No time recognized`)}</Text>
                <If when={typed()}><Text style={small}>{say(`从“${typed()!.said}”认出的。按回车加进日历`, `Read from “${typed()!.said}”. Press Return to add`)}</Text></If>
              </View>
            </If>
            <View style={{ gap: 2 }}>
              <Text style={{ fontSize: 14, fontWeight: 600, color: colors().text }}>{dayName(at())}</Text>
              <If when={months()[key()]?.[new Date(at()).getDate() - 1]?.full}>{(full) => <Text style={small}>{[full(), months()[key()]?.[new Date(at()).getDate() - 1]?.term, months()[key()]?.[new Date(at()).getDate() - 1]?.holiday].filter(Boolean).join("  ")}</Text>}</If>
            </View>
            <Each of={on(at())} key={(e) => `${e.id} ${e.start}`}>
              {(e) => (
                <View style={{ flexDirection: "row", gap: 10 }}>
                  <View style={{ width: 8, height: 8, borderRadius: 4, marginTop: 6, backgroundColor: e().color }} />
                  <View style={{ flex: 1, gap: 3 }}>
                    <Text style={{ fontSize: 14, lineHeight: 20, color: colors().text }}>{e().title}</Text>
                    <Text style={small}>{[span(e()), e().place.startsWith("http") ? "" : e().place].filter(Boolean).join("  ")}</Text>
                    <View style={{ flexDirection: "row", gap: 6, paddingTop: 3 }}>
                      <If when={e().link}>{(link) => <Button title={say("入会", "Join")} onPress={() => { closePanel(); void open(link()); }} />}</If>
                      <Button title={say("在日历里看", "Show in Calendar")} onPress={() => { closePanel(); void send({ show: e().id }); }} />
                      <Button title={say("删除", "Delete")} onPress={() => void drop(e())} />
                    </View>
                  </View>
                </View>
              )}
            </Each>
            <If when={!on(at()).length}><Text style={small}>{say("没有日程", "Nothing planned")}</Text></If>
          </View>
        </Scroll>
      </View>
    </If>
  );
}
function Calendars() {
  setChrome({ search: false, title: say("选日历", "Choose calendars") });
  untracked(() => { if (!allowed()) void send({ ask: true }); });
  const flip = async (id: string, on: boolean) => { await hidden.set(on ? hidden().filter((h) => h !== id) : [...hidden(), id]); await send({ hidden: hidden() }); };
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ padding: 20, gap: 10 }}>
        <Each of={calendars()} key={(c) => c.id}>
          {(c) => <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}><View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: c().color }} /><Check on={!hidden().includes(c().id)} label={`${c().title}  ${c().account}`} onChange={(on) => void flip(c().id, on)} /></View>}
        </Each>
        <If when={!calendars().length}><Text style={{ fontSize: 13, color: colors().sub }}>{say("还没有日历，或者系统没让 Atlas 读", "No calendars, or macOS isn’t letting Atlas read them")}</Text></If>
      </View>
    </Scroll>
  );
}
function Coming() {
  untracked(() => { if (!allowed()) void send({ ask: true }); });
  const actions = (e: Event): Action[] => [...(e.link ? [{ title: say("入会", "Join"), run: () => { closePanel(); return open(e.link!); } }] : []), { title: say("在日历里看", "Show in Calendar"), run: () => { closePanel(); return send({ show: e.id }); } }];
  return (
    <List
      items={soon().filter((e) => e.title.toLowerCase().includes(searchText().trim().toLowerCase()))}
      id={(e) => `${e.id} ${e.start}`}
      title={(e) => e.title}
      detail={(e) => `${dayName(e.start)} ${span(e)}`}
      selectFirst={searchText() !== ""}
      placeholder={say("找日程", "Find an event")}
      empty={allowed() === false ? say("系统没让 Atlas 读日历", "macOS isn’t letting Atlas read your calendars") : say("一周内没有日程", "Nothing in the next week")}
      actions={actions}
      always={[{ title: say("看整个月", "Month view"), run: () => openCommand("month") }]}
    />
  );
}
widget.onPick((id) => (id.startsWith("link ") ? open(id.slice(5)) : openCommand("month")));
tool({
  month: { view: () => <Month /> },
  soon: { view: () => <Coming /> },
  join: { run: join },
  calendars: { view: () => <Calendars /> },
}, () => {
  void connect();
  effect(() => void send({ bar: setting<boolean>("bar") !== false }));
  setInterval(tick, 15_000);
});
