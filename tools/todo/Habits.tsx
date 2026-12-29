// 待办的设置：左边一条线画出一天里什么时候会提醒，改了马上看到。
import { accent, fade, page, say, saveSetting, Segments, setting, SettingGroup, SettingRow, Shortcuts } from "atlas-sdk";
import { Scroll, Text, View } from "nsh";

const of = (id: string) => String(setting(id) ?? "");
const pad = (minutes: number) => `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
const FEET = 15 * 60;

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
        <SettingGroup title={say("做完的", "Finished")}>
          <SettingRow title={say("留多久", "Keep for")} note={of("keep") === "all" ? say("一直能翻回来看", "You can always look back") : say("到期的每天清一次，找不回来", "Older ones are cleared daily and can’t be recovered")}>{choice("keep", say("做完的留多久", "Keep finished to-dos"), [["all", "一直留着", "Forever"], ["90", "三个月", "3 months"], ["30", "一个月", "1 month"]])}</SettingRow>
        </SettingGroup>
        <SettingGroup title={say("快捷键", "Shortcuts")}><Shortcuts /></SettingGroup>
      </View>
    </Scroll>
  );
}
