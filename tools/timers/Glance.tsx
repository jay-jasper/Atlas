// 点菜单栏图标开的小窗：写一句就开始，下面是正在走的。
import { accent, Act, fade, inkOn, page, say, Symbol } from "atlas-sdk";
import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { readTimes } from "./time";

export interface Shown { id: string; name: string; time: string; /** 还剩几分之几。 */ part: number; paused: boolean; rang: boolean }
export interface GlanceProps {
  now: number;
  rows: Shown[];
  recent: { name: string; length: number; title: string }[];
  watch: { on: boolean; time: string; used: boolean };
  /** 刚拖好、等着起名字的是多久。 */
  naming: number | null;
  long: (ms: number) => string;
  spoken: (one: { ms: number; until?: number }) => string;
  begin: (name: string, ms: number) => unknown;
  toggle: (id: string) => unknown;
  more: (id: string) => unknown;
  remove: (id: string) => unknown;
  press: () => unknown;
  reset: () => unknown;
}
const RED = "#E5484D";

export function Glance(props: GlanceProps) {
  const typed = signal("");
  const said = () => (props.naming === null && typed().trim() ? readTimes(typed(), props.now) : []);
  const start = () => {
    const [first] = said();
    if (props.naming !== null) props.begin(typed().trim(), props.naming);
    else if (first) props.begin(first.name, first.ms);
    else return;
    typed.set("");
  };
  return (
    <View style={{ paddingVertical: 12, gap: 10 }}>
      <View style={{ paddingHorizontal: 12, gap: 8 }}>
        <Input
          testID="say" autoFocus={props.naming !== null} autoCorrect={false} value={typed()} onChange={({ value }) => typed.set(value)} onSubmit={start}
          accessibilityLabel={props.naming === null ? say("定一个时间", "Set a timer") : say("叫什么", "Name")}
          placeholder={props.naming === null ? say("25 泡面，或者 到 18:30", "25 tea, or until 18:30") : say(`${props.long(props.naming)}，叫什么？回车开始`, `${props.long(props.naming)}. Name it, then Return`)}
          style={{ height: 34, paddingHorizontal: 12, borderRadius: 10, fontSize: 14, color: page().text, placeholderColor: page().sub, backgroundColor: page().selected, outlineWidth: 0 }}
        />
        <If when={said().length} else={
          <If when={!typed() && props.recent.length}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              <Each of={props.recent} key={(one) => `${one.name} ${one.length}`}>
                {(one) => (
                  <View role="button" accessibilityLabel={say(`再来 ${one().title}`, `Again, ${one().title}`)} onPress={() => props.begin(one().name, one().length)} hoverStyle={{ backgroundColor: page().selected }} style={{ maxWidth: 130, height: 26, paddingHorizontal: 10, borderRadius: 13, justifyContent: "center", backgroundColor: fade(page().text, 0.06) }}>
                    <Text style={{ fontSize: 12, numberOfLines: 1, color: page().text }}>{one().title}</Text>
                  </View>
                )}
              </Each>
            </View>
          </If>
        }>
          <View style={{ gap: 2 }}>
            <Each of={said()} key="index">
              {(one) => (
                <View role="button" accessibilityLabel={say(`开始，${props.spoken(one())}`, `Start, ${props.spoken(one())}`)} onPress={() => { void props.begin(one().name, one().ms); typed.set(""); }} hoverStyle={{ backgroundColor: page().selected }} style={{ height: 30, paddingHorizontal: 12, borderRadius: 8, gap: 8, flexDirection: "row", alignItems: "center" }}>
                  <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: page().text }}>{one().name || say("计时", "Timer")}</Text>
                  <Text style={{ fontSize: 12, color: page().sub }}>{props.spoken(one())}</Text>
                </View>
              )}
            </Each>
          </View>
        </If>
      </View>
      <If when={props.rows.length} else={<Text style={{ paddingHorizontal: 24, paddingBottom: 4, fontSize: 12, lineHeight: 17, color: page().sub }}>{say("按住菜单栏的图标往下拖，也能定时间", "You can also hold the icon and drag down to set one")}</Text>}>
        <View>
          <Each of={props.rows} key={(row) => row.id}>
            {(row) => (
              <View role="group" accessibilityLabel={`${row().name}，${row().time}`} style={{ paddingHorizontal: 24, paddingVertical: 8, gap: 7 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={{ fontSize: row().rang ? 17 : 24, lineHeight: 28, fontWeight: 600, fontVariant: ["tabular-nums"], color: row().rang ? RED : row().paused ? page().sub : page().text }}>{row().time}</Text>
                    <Text style={{ fontSize: 12, numberOfLines: 1, color: page().sub }}>{row().paused ? say(`${row().name}，停着`, `${row().name}, paused`) : row().name}</Text>
                  </View>
                  <Act bare symbol="plus" title={say("加 1 分钟", "Add 1 minute")} onPress={() => props.more(row().id)} />
                  <If when={!row().rang}><Act bare symbol={row().paused ? "play.fill" : "pause.fill"} title={row().paused ? say("接着走", "Resume") : say("暂停", "Pause")} onPress={() => props.toggle(row().id)} /></If>
                  <Act bare symbol={row().rang ? "checkmark" : "xmark"} title={row().rang ? say("知道了", "Got it") : say("删掉", "Remove")} onPress={() => props.remove(row().id)} />
                </View>
                <View style={{ height: 3, borderRadius: 2, overflow: "hidden", backgroundColor: fade(page().text, 0.1) }}>
                  <View style={{ height: 3, borderRadius: 2, width: `${Math.round((row().rang ? 1 : Math.min(1, row().part)) * 100)}%`, backgroundColor: row().rang ? RED : row().paused ? page().sub : accent() }} />
                </View>
              </View>
            )}
          </Each>
        </View>
      </If>
      <View style={{ marginHorizontal: 12, height: 38, paddingLeft: 12, paddingRight: 6, borderRadius: 10, gap: 8, flexDirection: "row", alignItems: "center", backgroundColor: fade(page().text, 0.05) }}>
        <Symbol name="stopwatch" size={14} color={page().sub} />
        <Text style={{ flex: 1, fontSize: 13, fontVariant: ["tabular-nums"], color: page().text }}>{props.watch.used ? props.watch.time : say("秒表", "Stopwatch")}</Text>
        <If when={props.watch.used && !props.watch.on}><Act bare symbol="arrow.counterclockwise" title={say("归零", "Reset")} onPress={() => props.reset()} /></If>
        <View role="button" accessibilityLabel={props.watch.on ? say("停下秒表", "Stop the stopwatch") : say("开始秒表", "Start the stopwatch")} onPress={() => props.press()} hoverStyle={{ opacity: 0.85 }} style={{ height: 26, paddingHorizontal: 12, borderRadius: 8, justifyContent: "center", backgroundColor: props.watch.on ? page().selected : accent() }}>
          <Text style={{ fontSize: 12, fontWeight: 600, color: props.watch.on ? page().text : inkOn(accent()) }}>{props.watch.on ? say("停下", "Stop") : say("开始", "Start")}</Text>
        </View>
      </View>
    </View>
  );
}
