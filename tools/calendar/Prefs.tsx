// 日历自己的设置：一条真会变的菜单栏预览，提醒什么时候来，盖住整屏是什么样，农历要不要，看哪些日历。
import { accent, Act, Desk, fade, inkOn, look, Looks, menuBar, openInAtlas, page, perform, say, saveSetting, Segments, setting, SettingGroup, SettingRow, Sheet, Shortcuts, Symbol, Toggle } from "atlas-sdk";
import { effect, Scroll, signal, Text, untracked, View } from "nsh";
import { TitleBar } from "nsh/base";
import { CalendarList } from "./bits";
import { type Beside, barOf } from "./flow";
import { plusDays, weekOf } from "./grid";
import { allowed, china, clock, dayInfo, first, needMonth, noAccess, now, startOf } from "./live";
import { allow, allowed as mayRemind, trouble, turn, wanted } from "../todo/remind";

const Head = (props: { children: string }) => <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{props.children}</Text>;
const Note = (props: { children: string }) => <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{props.children}</Text>;

export function Prefs() {
  return (
    <Desk>
      <TitleBar style={{ height: 52, paddingLeft: 98, paddingRight: 16, alignItems: "center" }}>
        <Text role="header" style={{ flex: 1, fontSize: 17, fontWeight: 700, color: page().text }}>{say("日历设置", "Calendar settings")}</Text>
        <Act title={say("权限和卸载", "Permissions and uninstall")} symbol="arrow.up.forward" onPress={openInAtlas} />
      </TitleBar>
      <Scroll style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 24, paddingTop: 6, paddingBottom: 30, gap: 26 }}>
          <Strip />
          <Lead />
          <Cover />
          <Lunar />
          <SettingGroup title={say("日历中显示", "Also show in the calendar")}>
            <SettingRow title={say("到期的提醒事项", "Reminders that are due")} note={say("显示系统“提醒事项”中设有日期的项目，可直接勾选。仍由“提醒事项”负责提醒", "Items with a date from Apple Reminders. You can check them off here. Reminders still sends the reminders")}><Toggle bare label={say("显示到期的提醒事项", "Show due reminders")} value={wanted()} onChange={(on) => perform(() => turn(on))} /></SettingRow>
            <If when={wanted() && (trouble() || mayRemind() === false)}><SettingRow title={trouble() || say("尚未允许", "Not allowed yet")} note={say("需要允许 Atlas 读写提醒事项", "Allow Atlas to use Reminders")}><Act strong title={trouble() ? say("重试", "Try again") : say("允许", "Allow")} onPress={() => perform(() => allow())} /></SettingRow></If>
            <SettingRow title={say("周数", "Week numbers")} note={say("一年中的第几周，按系统“语言与地区”的设置计算", "Counted the way your Language & Region settings do")}><Toggle bare label={say("显示周数", "Show week numbers")} value={setting("weeks") === true} onChange={(on) => void saveSetting("weeks", on)} /></SettingRow>
          </SettingGroup>
          <View style={{ gap: 8 }}>
            <Head>{say("显示的日历", "Calendars to show")}</Head>
            <Sheet style={{ paddingHorizontal: 8, paddingBottom: 10 }}>
              <If when={allowed() !== false} else={<View style={{ padding: 10, gap: 12, alignItems: "flex-start" }}><Note>{noAccess().text}</Note><Act strong title={noAccess().button} onPress={() => perform(noAccess().run)} /></View>}><CalendarList /></If>
            </Sheet>
            <Note>{say("未勾选的日历不会显示、提醒，也不会出现在菜单栏中", "Unchecked ones don’t show, remind you or appear in the menu bar")}</Note>
          </View>
          <SettingGroup title={say("快捷键", "Shortcuts")}><Shortcuts /></SettingGroup>
          <View style={{ gap: 10 }}><Head>{say("样式", "Look")}</Head><Looks width={118} /></View>
        </View>
      </Scroll>
    </Desk>
  );
}

/** 菜单栏的示意：字是照真的算法算的，点下面的时刻看那时会写什么。 */
function Strip() {
  const MIN = 60_000;
  const MOMENTS = [["far", () => say("平时", "Usually"), 200], ["soon", () => say("会议前", "Before a meeting"), 23], ["now", () => say("即将开始", "About to start"), 1], ["on", () => say("进行中", "During it"), -18]] as const;
  type Moment = (typeof MOMENTS)[number][0];
  const moment = signal<Moment>("soon");
  const how = () => setting<Beside>("beside") ?? "next";
  const content = () => {
    const start = now() + MOMENTS.find(([id]) => id === moment())![2] * MIN;
    return barOf([{ id: "a", title: say("评审", "Review"), start, end: start + 30 * MIN, allDay: false, link: "https://" }], now(), { how: how(), plain: setting("plain") === true, allowed: true });
  };
  /** 菜单栏不跟主题，永远是半透明的灰。 */
  const ink = () => (look().dark ? "#FFFFFF" : "#1D1D1F");
  const words = () => (content().parts ?? []).map((p) => ("text" in p ? p.text : "")).join("");
  return (
    <View style={{ gap: 10 }}>
      <Head>{say("菜单栏", "Menu bar")}</Head>
      <Sheet>
        <View accessible accessibilityLabel={say(`菜单栏会显示日期${words() ? `和“${words()}”` : ""}`, `The menu bar shows the date${words() ? ` and “${words()}”` : ""}`)} style={{ height: 76, backgroundColor: fade(accent(), look().dark ? 0.3 : 0.2) }}>
          <View style={{ height: 30, paddingHorizontal: 14, gap: 16, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", backgroundColor: look().dark ? "#00000059" : "#FFFFFFA6" }}>
            <View style={{ height: 22, paddingHorizontal: 8, gap: 5, borderRadius: 6, flexDirection: "row", alignItems: "center", backgroundColor: fade(ink(), 0.1) }}>
              <Each of={content().parts ?? []} key="index">
                {(part) => {
                  const color = () => (content().alert ? (look().dark ? "#FF6961" : "#D70015") : ink());
                  return <If when={"symbol" in part() ? (part() as { symbol: string }).symbol : ""} else={<Text style={{ fontSize: 13, fontWeight: 500, fontVariant: ["tabular-nums"], color: color() }}>{(part() as { text?: string }).text ?? ""}</Text>}>{(name) => <Symbol name={name()} size={15} color={color()} />}</If>;
                }}
              </Each>
            </View>
            <Symbol name="wifi" size={14} color={ink()} /><Symbol name="battery.75percent" size={17} color={ink()} />
            <Text style={{ fontSize: 13, fontVariant: ["tabular-nums"], color: ink() }}>{clock(now())}</Text>
          </View>
        </View>
        <View style={{ padding: 14, gap: 12 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <Text style={{ flex: 1, fontSize: 12, color: page().sub }}>{say("预览不同时刻的显示内容", "Preview what it shows at different times")}</Text>
            <Segments label={say("预览时刻", "Moment to preview")} value={moment()} options={MOMENTS.map(([value, title]) => ({ value: value as Moment, title: title() }))} onChange={moment.set} />
          </View>
          <View style={{ height: 1, backgroundColor: page().shore }} />
          <View style={{ gap: 9 }}>
            <Text style={{ fontSize: 13, color: page().text }}>{say("图标旁显示", "Next to the icon")}</Text>
            <View style={{ flexDirection: "row" }}><Segments<Beside> label={say("图标旁显示", "Next to the icon")} value={how()} options={[{ value: "next", title: say("一小时内的下一场", "Next, within an hour") }, { value: "always", title: say("始终显示下一场", "Always the next") }, { value: "date", title: say("仅日期", "Just the date") }]} onChange={(next) => void saveSetting("beside", next)} /></View>
          </View>
          <SettingRow title={say("不显示标题", "Hide titles")} note={say("仅显示剩余分钟数，共享屏幕时其他人不会看到标题", "Shows only the minutes, which keeps event titles private while you share your screen")}><Toggle bare label={say("不显示标题", "Hide titles")} value={setting("plain") === true} onChange={(on) => void saveSetting("plain", on)} /></SettingRow>
          <If when={!menuBar.on()}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}><Text style={{ flex: 1, fontSize: 12, lineHeight: 17, color: page().sub }}>{say("图标尚未添加到菜单栏，可在 Atlas 的“工具”页面添加", "The icon isn’t in your menu bar. You can add it on the Tools page in Atlas")}</Text><Act title={say("前往添加", "Go to Tools")} onPress={openInAtlas} /></View>
          </If>
        </View>
      </Sheet>
    </View>
  );
}

/** 提前几分钟：一条往开始走的线，铃铛放在哪就什么时候响。 */
function Lead() {
  const STOPS = [30, 15, 10, 5, 3, 1, 0];
  const lead = () => Number(setting("lead") ?? 5);
  const stops = () => [...new Set([...STOPS, lead()])].sort((a, b) => b - a);
  const label = () => say("提前提醒", "Remind me before it starts");
  return (
    <View style={{ gap: 8 }}>
      <Head>{label()}</Head>
      <Sheet style={{ paddingHorizontal: 14, paddingTop: 16, paddingBottom: 14, gap: 12 }}>
        <View role="radiogroup" accessibilityLabel={label()} style={{ flexDirection: "row" }}>
          <View style={{ position: "absolute", left: 0, right: 0, top: 15, height: 2, borderRadius: 1, backgroundColor: page().selected }} />
          <Each of={stops()} key={(n) => n}>
            {(n) => {
              const on = () => n() === lead();
              const name = () => (n() ? say(`${n()} 分`, `${n()} min`) : say("不提醒", "Never"));
              return (
                <View role="radio" accessibilityLabel={name()} accessibilityState={{ checked: on() }} onPress={() => void saveSetting("lead", n())} style={{ flex: 1, gap: 6, alignItems: "center" }}>
                  <View hoverStyle={on() ? undefined : { backgroundColor: page().shore }} style={{ width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: on() ? accent() : page().water }}>
                    <If when={on()} else={<View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: fade(page().sub, 0.6) }} />}><Symbol name={n() ? "bell.fill" : "bell.slash.fill"} size={14} color={inkOn(accent())} /></If>
                  </View>
                  <Text style={{ fontSize: 12, fontWeight: on() ? 600 : 400, color: on() ? page().text : page().sub }}>{name()}</Text>
                </View>
              );
            }}
          </Each>
        </View>
        <Note>{say("每场日程都会单独提醒，包括连续的日程。如果系统“日历”也会提醒，可以关闭其中一个，避免重复", "Every event gets its own reminder, including back-to-back ones. If the Calendar app reminds you too, turn one of them off")}</Note>
      </Sheet>
    </View>
  );
}

/** 整屏提醒：三张小屏幕，画的就是到时候的样子。 */
function Cover() {
  const label = () => say("开始前一分钟全屏提醒", "Full-screen reminder a minute before");
  const kinds = [["off", () => say("从不", "Never")], ["calls", () => say("有会议链接的", "With a meeting link")], ["all", () => say("所有日程，全天的除外", "All but all-day events")]] as const;
  return (
    <View style={{ gap: 10 }}>
      <Head>{label()}</Head>
      <View role="radiogroup" accessibilityLabel={label()} style={{ flexDirection: "row", gap: 14 }}>
        <Each of={kinds} key={([id]) => id}>
          {(kind) => {
            const id = () => kind()[0];
            const on = () => (setting<string>("cover") ?? "off") === id();
            const pill = (width: number, color: string) => <View style={{ width, height: 8, borderRadius: 4, backgroundColor: color }} />;
            return (
              <View role="radio" accessibilityLabel={kind()[1]()} accessibilityState={{ checked: on() }} onPress={() => void saveSetting("cover", id())} style={{ flex: 1, gap: 8 }}>
                <View style={{ height: 104, borderRadius: 14, overflow: "hidden", alignItems: "center", justifyContent: "center", gap: 7, backgroundColor: id() === "off" ? page().water : "#26262A", boxShadow: on() ? `0 0 0 3px ${accent()}` : `0 0 0 1px ${fade(page().text, 0.12)}` }}>
                  <If when={id() !== "off"} else={<View style={{ width: "62%", gap: 8 }}><Each of={["90%", "70%", "82%", "46%"] as const}>{(width) => <View style={{ width: width(), height: 5, borderRadius: 3, backgroundColor: fade(page().text, 0.16) }} />}</Each></View>}>
                    <Text style={{ fontSize: 9, color: "#FFFFFFB3" }}>{say("42 秒后开始", "Starts in 42 s")}</Text>
                    <Text style={{ fontSize: 17, lineHeight: 21, fontWeight: 700, color: "#FFFFFF" }}>{id() === "calls" ? say("评审", "Review") : say("接孩子", "School pick-up")}</Text>
                    <View style={{ flexDirection: "row", gap: 5 }}>{pill(id() === "calls" ? 30 : 24, id() === "calls" ? "#FFFFFFD9" : "#FFFFFF80")}{pill(34, "#FFFFFF4D")}</View>
                  </If>
                </View>
                <Text style={{ fontSize: 13, textAlign: "center", numberOfLines: 2, fontWeight: on() ? 600 : 400, color: page().text }}>{kind()[1]()}</Text>
              </View>
            );
          }}
        </Each>
      </View>
      <Note>{say("正在开会或录音时不会全屏显示，改为普通通知", "While you’re in a call or recording, you get a normal notification instead")}</Note>
    </View>
  );
}

/** 农历：这一周真的会长什么样。 */
function Lunar() {
  const today = () => startOf(now());
  const week = () => weekOf(today(), first());
  effect(() => { china(); const days = week(); untracked(() => { needMonth(days[0]!); needMonth(plusDays(days[0]!, 6)); }); });
  const label = () => say("农历、节气和放假调休", "Chinese lunar dates and holidays");
  return (
    <View style={{ gap: 8 }}>
      <Head>{label()}</Head>
      <Sheet style={{ padding: 14, gap: 14 }}>
        <View accessible accessibilityLabel={china() ? say("日历中显示农历和放假安排", "Lunar dates and holidays are shown") : say("日历中仅显示日期", "Only dates are shown")} style={{ flexDirection: "row" }}>
          <Each of={week()} key={(day) => day}>
            {(day) => {
              const info = () => dayInfo(day());
              const on = () => day() === today();
              return (
                <View style={{ flex: 1, height: 52, gap: 3, alignItems: "center" }}>
                  <View style={{ width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: on() ? accent() : "transparent" }}><Text style={{ fontSize: 16, fontVariant: ["tabular-nums"], color: on() ? inkOn(accent()) : page().text }}>{String(new Date(day()).getDate())}</Text></View>
                  <Text style={{ fontSize: 11, lineHeight: 14, numberOfLines: 1, color: info()?.term || info()?.off ? accent() : page().sub }}>{`${info()?.off === undefined ? "" : info()!.off ? "休 " : "班 "}${info()?.term ?? info()?.moon ?? ""}`}</Text>
                </View>
              );
            }}
          </Each>
        </View>
        <View style={{ flexDirection: "row" }}><Segments label={label()} value={setting<string>("china") ?? "auto"} options={[{ value: "auto", title: say("跟随语言", "Follow language") }, { value: "on", title: say("显示", "Show") }, { value: "off", title: say("不显示", "Hide") }]} onChange={(next) => void saveSetting("china", next)} /></View>
      </Sheet>
    </View>
  );
}
