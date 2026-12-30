// 待办的设置：左边一条线画出一天里什么时候会提醒，改了马上看到。
import { accent, Act, fade, page, perform, say, saveSetting, Segments, setting, SettingGroup, SettingRow, Shortcuts, Toggle } from "atlas-sdk";
import { keymap, Scroll, Text, View } from "nsh";
import { allow, allowed, mac, turn, wanted } from "./reminders";

const of = (id: string) => String(setting(id) ?? "");
const pad = (minutes: number) => `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
const FEET = 15 * 60;
const KEYS = (): [string, string][] => {
  const label = (key: string) => keymap.label(key);
  return [
    ["↑ ↓", say("选一件事", "Select a to-do")], [say("空格", "Space"), say("做完了", "Mark as done")], [say("回车", "Return"), say("打开它", "Open it")], ["T", say("挪到今天", "Move to today")],
    ["M", say("挪到明天", "Move to tomorrow")], ["D", say("选日子和几点", "Pick a day and time")], [`${label("ctrl+[")} ${label("ctrl+]")}`, say("提前、推后一天", "A day earlier or later")], [`${label("alt+up")} ${label("alt+down")}`, say("换先后，有钟点的早晚一刻", "Reorder, or shift by 15 min")],
    ["C", say("放进日历", "Add to Calendar")], [label("backspace"), say("删掉", "Delete")], [label("mod+n"), say("写一件新的", "Write a new one")], [label("mod+z"), say("撤销", "Undo")],
  ];
};

export function Habits() {
  const morning = () => Number(of("morning")) || 0;
  const ahead = () => Number(of("ahead")) || 0;
  const marks = () => [
    ...(morning() ? [{ at: morning(), rings: true, title: say("今天有 2 件没定几点的", "2 to-dos without a time today"), note: say("买菜、回李老师的邮件", "Buy groceries, reply to Li") }] : []),
    ...(ahead() ? [{ at: FEET - ahead(), rings: true, title: say("交周报", "Send the report"), note: say(`还有 ${ahead()} 分钟`, `In ${ahead()} min`) }] : []),
    { at: FEET, rings: !ahead(), title: say("交周报", "Send the report"), note: ahead() ? say("到点了，不再响", "Due. No second reminder") : say("到点提醒", "Reminds you now") },
  ];
  const choice = (id: string, label: string, options: [string, string, string][]) => (
    <Segments label={label} value={of(id)} options={options.map(([value, zh, en]) => ({ value, title: say(zh, en) }))} onChange={(next) => void saveSetting(id, next)} />
  );
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ width: "100%", maxWidth: 680, alignSelf: "center", paddingHorizontal: 28, paddingTop: 10, paddingBottom: 32, gap: 26 }}>
        <View accessible accessibilityLabel={say(`一天里会提醒的时候：${marks().filter((m) => m.rings).map((m) => pad(m.at)).join("、")}`, `Reminders in a day: ${marks().filter((m) => m.rings).map((m) => pad(m.at)).join(", ")}`)} style={{ paddingVertical: 6 }}>
          <Each of={marks()} key={(m) => `${m.at} ${m.rings}`}>
            {(mark, i) => (
              <View style={{ height: 62, flexDirection: "row" }}>
                <Text style={{ width: 58, paddingTop: 12, textAlign: "right", fontSize: 13, fontVariant: ["tabular-nums"], fontWeight: mark().rings ? 600 : 400, color: mark().rings ? page().text : page().sub }}>{pad(mark().at)}</Text>
                <View style={{ width: 44 }}>
                  <View style={{ position: "absolute", left: 20.5, width: 3, top: i() === 0 ? 20 : 0, bottom: i() === marks().length - 1 ? 40 : 0, backgroundColor: accent() }} />
                  <View style={{ position: "absolute", left: 14, top: 13, width: 16, height: 16, borderRadius: 8, borderWidth: 3, borderColor: accent(), backgroundColor: mark().rings ? accent() : page().panel }} />
                </View>
                <View style={{ flex: 1, height: 52, paddingHorizontal: 14, gap: 3, borderRadius: 12, justifyContent: "center", backgroundColor: mark().rings ? page().water : "transparent", boxShadow: mark().rings ? `0 4px 14px ${fade(page().text, 0.08)}` : "none" }}>
                  <Text style={{ fontSize: 13, fontWeight: 600, numberOfLines: 1, color: mark().rings ? page().text : page().sub }}>{mark().title}</Text>
                  <Text style={{ fontSize: 12, numberOfLines: 1, color: page().sub }}>{mark().note}</Text>
                </View>
              </View>
            )}
          </Each>
        </View>
        <SettingGroup title={say("提醒", "Reminders")}>
          <SettingRow title={say("写了几点的", "To-dos with a time")} note={say("提前这么久响一次", "Rings once, this long before")}>{choice("ahead", say("提前多久提醒", "Remind me ahead"), [["0", "到点", "On time"], ["5", "5 分钟", "5 min"], ["10", "10 分钟", "10 min"], ["30", "半小时", "30 min"]])}</SettingRow>
          <SettingRow title={say("没写几点的", "To-dos without a time")} note={say("每天早上一起说一遍，过期的也算", "Listed together each morning, late ones too")}>{choice("morning", say("早上几点说一遍", "Morning summary"), [["off", "不用", "Off"], ["480", "8 点", "8 am"], ["540", "9 点", "9 am"], ["600", "10 点", "10 am"]])}</SettingRow>
        </SettingGroup>
        <If when={mac}>
          <SettingGroup title={say("收进来的", "Collected items")}>
            <SettingRow title={say("记下从哪来", "Remember where it came from")} note={of("source") === "page" ? say("第一次从浏览器收东西时，系统会问能不能让 Atlas 控制它。火狐问不到网址，只记应用", "macOS asks to let Atlas control your browser the first time. Firefox can’t share its page, so only the app is kept") : of("source") === "off" ? say("只留内容，点不回去", "Keeps only the content") : say("点一下回到那个应用", "One click takes you back to that app")}>{choice("source", say("记下从哪来", "Remember where it came from"), [["app", "应用", "App"], ["page", "应用和网页", "App and page"], ["off", "不记", "Off"]])}</SettingRow>
          </SettingGroup>
          <SettingGroup title={say("系统的提醒事项", "Apple Reminders")}>
            <SettingRow title={say("把没做完的也列在这里", "Show what’s left there")} note={say("和待办排在一起，能打勾。只看不存，也不同步；到点由它自己提醒", "Listed with your to-dos so you can tick them off. Not saved or synced, and Reminders still does the reminding")}><Toggle bare label={say("列出系统的提醒事项", "Show Apple Reminders")} value={wanted()} onChange={(on) => perform(() => turn(on))} /></SettingRow>
            <If when={wanted() && allowed() === false}><SettingRow title={say("还没有允许", "Not allowed yet")} note={say("要你允许 Atlas 读写提醒事项", "Allow Atlas to use Reminders")}><Act strong title={say("允许", "Allow")} onPress={() => perform(allow)} /></SettingRow></If>
          </SettingGroup>
        </If>
        <SettingGroup title={say("做完的", "Finished")}>
          <SettingRow title={say("留多久", "Keep for")} note={of("keep") === "all" ? say("一直能翻回来看", "You can always look back") : say("到期的每天清一次，找不回来", "Older ones are cleared daily and can’t be recovered")}>{choice("keep", say("做完的留多久", "Keep finished to-dos"), [["all", "一直留着", "Forever"], ["90", "三个月", "3 months"], ["30", "一个月", "1 month"]])}</SettingRow>
        </SettingGroup>
        <SettingGroup title={say("快捷键", "Shortcuts")}><Shortcuts /></SettingGroup>
        <SettingGroup title={say("在时间轴里用键盘", "Keyboard in the timeline")}>
          <View style={{ paddingVertical: 10, flexDirection: "row", flexWrap: "wrap", rowGap: 8 }}>
            <Each of={KEYS()} key={(k) => k[1]}>{(k) => <View style={{ width: "50%", paddingRight: 12, gap: 10, flexDirection: "row", alignItems: "center" }}><Text style={{ width: 62, fontSize: 12, fontWeight: 600, color: page().text }}>{k()[0]}</Text><Text style={{ flex: 1, fontSize: 12, lineHeight: 17, color: page().sub }}>{k()[1]}</Text></View>}</Each>
          </View>
        </SettingGroup>
      </View>
    </Scroll>
  );
}
