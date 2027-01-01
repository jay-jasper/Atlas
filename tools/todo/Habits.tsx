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
    ["↑ ↓", say("选择待办", "Select a to-do")], [say("空格", "Space"), say("标为完成", "Mark as done")], [say("回车", "Return"), say("打开", "Open")], ["T", say("移到今天", "Move to today")],
    ["M", say("移到明天", "Move to tomorrow")], ["D", say("设置日期和时间", "Set date and time")], [`${label("ctrl+[")} ${label("ctrl+]")}`, say("提前或推后一天", "A day earlier or later")], [`${label("alt+up")} ${label("alt+down")}`, say("调整顺序；有时间的提前或推后 15 分钟", "Reorder, or shift a timed one by 15 min")],
    ["C", say("添加到日历", "Add to Calendar")], [label("backspace"), say("删除", "Delete")], [label("mod+n"), say("新建待办", "New to-do")], [label("mod+z"), say("撤销", "Undo")],
  ];
};

export function Habits() {
  const morning = () => Number(of("morning")) || 0;
  const ahead = () => Number(of("ahead")) || 0;
  const marks = () => [
    ...(morning() ? [{ at: morning(), rings: true, title: say("今天有 2 件待办未设置时间", "Without a time today: 2"), note: say("买菜、回李老师的邮件", "Buy groceries, reply to Li") }] : []),
    ...(ahead() ? [{ at: FEET - ahead(), rings: true, title: say("交周报", "Send the report"), note: say(`${ahead()} 分钟后`, `In ${ahead()} min`) }] : []),
    { at: FEET, rings: !ahead(), title: say("交周报", "Send the report"), note: ahead() ? say("时间到，不再提醒", "Due. No further reminder") : say("准时提醒", "Reminder at this time") },
  ];
  const choice = (id: string, label: string, options: [string, string, string][]) => (
    <Segments label={label} value={of(id)} options={options.map(([value, zh, en]) => ({ value, title: say(zh, en) }))} onChange={(next) => void saveSetting(id, next)} />
  );
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ width: "100%", maxWidth: 680, alignSelf: "center", paddingHorizontal: 28, paddingTop: 10, paddingBottom: 32, gap: 26 }}>
        <View accessible accessibilityLabel={say(`一天中的提醒时间：${marks().filter((m) => m.rings).map((m) => pad(m.at)).join("、")}`, `Reminder times: ${marks().filter((m) => m.rings).map((m) => pad(m.at)).join(", ")}`)} style={{ paddingVertical: 6 }}>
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
          <SettingRow title={say("有时间的待办", "To-dos with a time")} note={say("提前提醒一次", "One reminder, this long before")}>{choice("ahead", say("提前提醒", "Remind me early"), [["0", "准时", "On time"], ["5", "5 分钟", "5 min"], ["10", "10 分钟", "10 min"], ["30", "30 分钟", "30 min"]])}</SettingRow>
          <SettingRow title={say("没有时间的待办", "To-dos without a time")} note={say("每天早上汇总提醒，包括已过期的", "Listed together each morning, including overdue ones")}>{choice("morning", say("早间汇总时间", "Morning summary"), [["off", "关闭", "Off"], ["480", "8 点", "8 am"], ["540", "9 点", "9 am"], ["600", "10 点", "10 am"]])}</SettingRow>
        </SettingGroup>
        <If when={mac}>
          <SettingGroup title={say("收集的内容", "Collected items")}>
            <SettingRow title={say("记录来源", "Save the source")} note={of("source") === "page" ? say("首次从浏览器收集内容时，系统会询问是否允许 Atlas 控制浏览器。Firefox 无法提供网址，仅记录应用", "The first time, macOS asks to let Atlas control your browser. Firefox can’t share its page, so only the app is saved") : of("source") === "off" ? say("仅保留内容，无法返回来源", "Keeps only the content, with no link back") : say("点击即可返回来源应用", "Click to go back to that app")}>{choice("source", say("记录来源", "Save the source"), [["app", "应用", "App"], ["page", "应用和网页", "App and page"], ["off", "不记录", "Off"]])}</SettingRow>
          </SettingGroup>
          <SettingGroup title={say("系统提醒事项", "Apple Reminders")}>
            <SettingRow title={say("显示未完成的项目", "Show incomplete items")} note={say("与待办一起显示，可以勾选。不会保存或同步，仍由“提醒事项”负责提醒", "Shown with your to-dos so you can check them off. They aren’t saved or synced, and Reminders still sends the reminders")}><Toggle bare label={say("显示系统提醒事项", "Show Apple Reminders")} value={wanted()} onChange={(on) => perform(() => turn(on))} /></SettingRow>
            <If when={wanted() && allowed() === false}><SettingRow title={say("尚未允许", "Not allowed yet")} note={say("需要允许 Atlas 读写提醒事项", "Allow Atlas to use Reminders")}><Act strong title={say("允许", "Allow")} onPress={() => perform(allow)} /></SettingRow></If>
          </SettingGroup>
        </If>
        <SettingGroup title={say("已完成的待办", "Completed")}>
          <SettingRow title={say("保留时长", "Keep for")} note={of("keep") === "all" ? say("随时可以查看", "You can look back at any time") : say("超过期限的每天清理一次，无法恢复", "Older ones are deleted daily and can’t be recovered")}>{choice("keep", say("保留已完成的待办", "Keep completed to-dos"), [["all", "永久", "Forever"], ["90", "三个月", "3 months"], ["30", "一个月", "1 month"]])}</SettingRow>
        </SettingGroup>
        <SettingGroup title={say("快捷键", "Shortcuts")}><Shortcuts /></SettingGroup>
        <SettingGroup title={say("时间轴键盘操作", "Timeline keyboard shortcuts")}>
          <View style={{ paddingVertical: 10, flexDirection: "row", flexWrap: "wrap", rowGap: 8 }}>
            <Each of={KEYS()} key={(k) => k[1]}>{(k) => <View style={{ width: "50%", paddingRight: 12, gap: 10, flexDirection: "row", alignItems: "center" }}><Text style={{ width: 62, fontSize: 12, fontWeight: 600, color: page().text }}>{k()[0]}</Text><Text style={{ flex: 1, fontSize: 12, lineHeight: 17, color: page().sub }}>{k()[1]}</Text></View>}</Each>
          </View>
        </SettingGroup>
      </View>
    </Scroll>
  );
}
