// 休息以前的一条提示，和盖住屏幕的休息画面。
import { Button, colors, say, Tip } from "atlas-sdk";
import { platform, reduceMotion, signal, Text, View } from "nsh";

export function Soon(props: { seconds: number; later: () => void; skip: () => void; now: () => void }) {
  return (
    <Tip testID="soon">
      <Text style={{ fontSize: 13, fontVariant: ["tabular-nums"], color: colors().text, marginRight: 4 }}>{say(`${props.seconds} 秒后休息`, `Break in ${props.seconds} s`)}</Text>
      <Button title={say("推迟 5 分钟", "Postpone by 5 minutes")} onPress={props.later} />
      <Button title={say("跳过", "Skip")} onPress={props.skip} />
      <Button title={say("立即休息", "Break now")} onPress={props.now} />
    </Tip>
  );
}

const TIPS: [string, string][] = [["看看六米以外的地方", "Look at something 20 feet away"], ["站起来走一走", "Stand up and walk a little"], ["转转脖子，放松肩膀", "Roll your neck and relax your shoulders"], ["喝点水", "Have some water"], ["闭上眼睛，慢慢呼吸", "Close your eyes and breathe slowly"]];
export const anyTip = () => say(...TIPS[Math.floor(Math.random() * TIPS.length)]!);
const clock = (n: number) => (n > 90 ? `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}` : String(n));

export function Rest(props: { tip: string; left: number; end: () => void }) {
  const shown = signal(false);
  setTimeout(() => shown.set(true), 0);
  return (
    <View testID="rest" macos={{ backdrop: { material: "fullScreenUI", blending: "behindWindow", state: "active" } }} style={{ flex: 1, opacity: shown() ? 1 : 0, transitionProperty: "opacity", transitionDuration: reduceMotion() ? 0 : 400 }}>
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 20, backgroundColor: platform.os === "windows" ? "rgba(18,18,20,0.95)" : "rgba(0,0,0,0.55)" }}>
        <Text style={{ fontSize: 30, fontWeight: "500", color: "#FFFFFF" }}>{props.tip}</Text>
        <Text style={{ fontSize: 20, fontVariant: ["tabular-nums"], color: "rgba(255,255,255,0.7)" }}>{clock(props.left)}</Text>
        <View role="button" accessibilityLabel={say("结束休息", "End break")} onPress={props.end} style={{ paddingHorizontal: 16, height: 30, borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.18)" }} hoverStyle={{ backgroundColor: "rgba(255,255,255,0.28)" }}>
          <Text style={{ fontSize: 13, color: "#FFFFFF" }}>{say("结束休息", "End break")}</Text>
        </View>
      </View>
    </View>
  );
}
