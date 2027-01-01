// “网络好不好”：一句话，三个数，和点了才测的测速。监控台的网络页用大的，小窗用一小条。
import { accent, Act, fade, page, perform, say, Sheet, Symbol } from "atlas-sdk";
import { cleanup, Text, View } from "nsh";
import { sizeText } from "../shared/units";
import { enough, factsOf, mega, wordsOf } from "./link";
import { broken, fault, measure, recent, speed, stopMeasure, watchLink } from "./linking";

const said = () => {
  const now = recent().at(-1);
  if (broken()) return { symbol: "exclamationmark.triangle", title: say("无法检测网络", "Can’t check the network"), note: broken(), bad: true };
  const what = fault();
  return now && what ? wordsOf(what, now) : { symbol: "wifi", title: say("正在检查网络…", "Checking the network…"), note: say("正在检测信号、路由器和互联网", "Checking signal, router and internet"), bad: false };
};
const facts = () => { const now = recent().at(-1); return now && !broken() ? factsOf(now) : []; };

function Mark(props: { size: number }) {
  return (
    <View style={{ width: props.size, height: props.size, borderRadius: props.size / 2, alignItems: "center", justifyContent: "center", backgroundColor: said().bad ? accent() : fade(accent(), 0.16) }}>
      <Symbol name={said().symbol} size={props.size * 0.42} color={said().bad ? page().panel : accent()} />
    </View>
  );
}

export function Health() {
  watchLink();
  cleanup(stopMeasure);
  const costly = () => recent().at(-1)?.costly === true;
  const offline = () => recent().at(-1)?.up === false;
  const found = () => (speed().step === "done" ? speed().found : undefined);
  const note = () => {
    const now = speed();
    if (now.step === "busy") return say("正在测速，最多 15 秒。离开此页会停止。", "Testing, up to 15 seconds. Leaving this page stops the test.");
    if (now.step === "failed") return now.why ?? "";
    if (now.found) return `${enough(now.found)}${now.found.used ? say(`。本次使用了 ${sizeText(now.found.used)}。`, `. This test used ${sizeText(now.found.used)}`) : ""}`;
    const cost = say("使用苹果的服务器，最多 15 秒。网速越快，消耗的流量越多：100 Mbps 约 200 MB，1 Gbps 可能达到 2 GB。", "Uses Apple’s servers, up to 15 seconds. Faster connections use more data: about 200 MB at 100 Mbps, up to 2 GB at 1 Gbps.");
    return costly() ? say(`当前使用手机热点，会消耗流量。${cost}`, `You’re on a phone hotspot, so this uses mobile data. ${cost}`) : cost;
  };
  return (
    <Sheet>
      <View style={{ minHeight: 84, paddingHorizontal: 18, paddingVertical: 14, gap: 14, flexDirection: "row", alignItems: "center" }}>
        <Mark size={40} />
        <View role="group" style={{ flex: 1, gap: 2 }}>
          <Text role="header" style={{ fontSize: 17, lineHeight: 23, fontWeight: 700, numberOfLines: 1, color: page().text }}>{said().title}</Text>
          <Text style={{ fontSize: 12, lineHeight: 17, numberOfLines: 2, color: page().sub }}>{said().note}</Text>
        </View>
        <View style={{ gap: 22, flexDirection: "row" }}>
          <Each of={facts()} key={(one) => one.id}>
            {(one) => (
              <View role="group" accessibilityLabel={[one().name, one().value, one().note].filter(Boolean).join(say("，", ", "))} style={{ minWidth: 74, gap: 1 }}>
                <Text style={{ fontSize: 11, lineHeight: 15, color: page().sub }}>{one().name}</Text>
                <Text style={{ fontSize: 16, lineHeight: 21, fontWeight: 600, fontVariant: ["tabular-nums"], color: page().text }}>{one().value}</Text>
                <Text style={{ height: 14, fontSize: 11, lineHeight: 14, fontVariant: ["tabular-nums"], color: page().sub }}>{one().note ?? ""}</Text>
              </View>
            )}
          </Each>
        </View>
      </View>
      <View style={{ minHeight: 56, marginHorizontal: 18, paddingVertical: 11, gap: 18, borderTopWidth: 1, borderColor: page().shore, flexDirection: "row", alignItems: "center" }}>
        <If when={found()} else={<Text style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{say("测速", "Speed test")}</Text>}>
          {(one) => (
            <View style={{ gap: 16, flexDirection: "row" }}>
              <Text style={{ fontSize: 15, fontWeight: 600, fontVariant: ["tabular-nums"], color: page().text }}>{`↓ ${mega(one().down)}`}</Text>
              <Text style={{ fontSize: 15, fontWeight: 600, fontVariant: ["tabular-nums"], color: page().text }}>{`↑ ${mega(one().up)}`}</Text>
            </View>
          )}
        </If>
        <Text style={{ flex: 1, fontSize: 12, lineHeight: 17, color: page().sub }}>{note()}</Text>
        <If when={speed().step === "busy"} else={<Act title={speed().step === "none" ? say("开始测速", "Run test") : say("重新测速", "Test again")} symbol="speedometer" disabled={offline()} onPress={() => perform(measure)} />}>
          <Act title={say("停止", "Stop")} symbol="stop.fill" onPress={stopMeasure} />
        </If>
      </View>
    </Sheet>
  );
}

/** 小窗里的一小条。测速在监控台。 */
export function HealthLine() {
  watchLink();
  return (
    <View style={{ gap: 8 }}>
      <View style={{ minHeight: 34, gap: 10, flexDirection: "row", alignItems: "center" }}>
        <Mark size={26} />
        <View role="group" style={{ flex: 1 }}>
          <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: 600, numberOfLines: 1, color: page().text }}>{said().title}</Text>
          <If when={said().bad}><Text style={{ fontSize: 11, lineHeight: 15, numberOfLines: 3, color: page().sub }}>{said().note}</Text></If>
        </View>
      </View>
      <View style={{ minHeight: 32, flexDirection: "row", gap: 8 }}>
        <Each of={facts()} key={(one) => one.id}>
          {(one) => (
            <View role="group" accessibilityLabel={`${one().name}${say("，", ", ")}${one().value}`} style={{ flex: 1, gap: 1 }}>
              <Text style={{ fontSize: 11, lineHeight: 14, numberOfLines: 1, color: page().sub }}>{one().name}</Text>
              <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: 600, numberOfLines: 1, fontVariant: ["tabular-nums"], color: page().text }}>{one().value}</Text>
            </View>
          )}
        </Each>
      </View>
    </View>
  );
}
