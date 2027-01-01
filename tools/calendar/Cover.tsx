// 快开始了，盖住整个屏幕提醒，不会错过。用户在设置里打开了才有。
import { type Overlay, overlay, say, system } from "atlas-sdk";
import { keymap, reduceMotion, signal, Text, View } from "nsh";

export interface Calling { title: string; start: number; /** 几点到几点、在哪。 */ about: string; /** 没有会议链接的没有。 */ join?: () => unknown }
/** 刚弹出来时用户可能正在打字，头一秒半的按键不算。 */
const CALM = 1500;
/** 人不在，开始五分钟后自己收起。 */
const GIVE_UP = 300_000;
let shown: Overlay | undefined;
let again: ReturnType<typeof setTimeout> | undefined;

/** 正在开会或录音就不盖，返回 `false`。 */
export async function cover(one: Calling): Promise<boolean> {
  clearTimeout(again);
  shown?.close();
  shown = undefined;
  if ((await system.busy()) === "call") return false;
  open(one);
  return true;
}
function open(one: Calling): void {
  const born = Date.now();
  const now = signal(born);
  let over = false;
  const end = () => { over = true; clearInterval(timer); if (shown === mine) shown = undefined; mine.close(); };
  const later = () => { end(); again = setTimeout(() => void cover(one).catch((error: unknown) => console.warn(String(error))), 60_000); };
  const go = () => { end(); void Promise.resolve(one.join?.()).catch((error: unknown) => console.warn(String(error))); };
  const mine = overlay.open(() => <Call one={one} now={now()} born={born} go={one.join ? go : undefined} later={later} enough={end} />, { at: "cover", screens: "all", keys: true, title: one.title });
  shown = mine;
  const timer = setInterval(() => { now.set(Date.now()); if (Date.now() - one.start > GIVE_UP) end(); }, 1000);
  // 用户按了 Esc：是一分钟后再提醒。刚弹出来就按的，多半是按给别的应用的，马上再盖上
  mine.onClose(() => {
    if (over) return;
    if (Date.now() - born < CALM) { over = true; clearInterval(timer); return open(one); }
    later();
  });
}

function Call(props: { one: Calling; now: number; born: number; go?: () => void; later: () => void; enough: () => void }) {
  const on = signal(false);
  setTimeout(() => on.set(true), 0);
  const seconds = () => Math.ceil((props.one.start - props.now) / 1000);
  keymap.bind("enter", () => { if (Date.now() - props.born > CALM) (props.go ?? props.enough)(); });
  const button = (title: string, run: () => void, main = false) => (
    <View role="button" accessibilityLabel={title} onPress={run} style={{ height: 36, paddingHorizontal: 20, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: main ? "rgba(255,255,255,0.92)" : "rgba(255,255,255,0.18)" }} hoverStyle={{ backgroundColor: main ? "#FFFFFF" : "rgba(255,255,255,0.28)" }}>
      <Text style={{ fontSize: 17, color: main ? "#1D1D1F" : "#FFFFFF" }}>{title}</Text>
    </View>
  );
  const later = () => button(say("1 分钟后提醒", "Remind me in 1 minute"), props.later);
  return (
    <View testID="call" macos={{ backdrop: { material: "fullScreenUI", blending: "behindWindow", state: "active" } }} style={{ flex: 1, opacity: on() ? 1 : 0, transitionProperty: "opacity", transitionDuration: reduceMotion() ? 0 : 250 }}>
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 18, backgroundColor: "rgba(0,0,0,0.45)" }}>
        <Text style={{ fontSize: 24, fontWeight: 500, fontVariant: ["tabular-nums"], color: "#FFFFFF" }}>{seconds() > 0 ? say(`${seconds()} 秒后开始`, `Starts in ${seconds()} s`) : say("已经开始了", "It has started")}</Text>
        <Text role="header" style={{ maxWidth: 1000, paddingHorizontal: 60, fontSize: 52, lineHeight: 62, fontWeight: 700, textAlign: "center", numberOfLines: 3, color: "#FFFFFF" }}>{props.one.title}</Text>
        <Text style={{ fontSize: 20, marginBottom: 18, color: "rgba(255,255,255,0.7)" }}>{props.one.about}</Text>
        <If when={props.go} else={<View style={{ flexDirection: "row", gap: 14 }}>{button(say("关闭", "Dismiss"), props.enough)}{later()}</View>}>
          <View style={{ flexDirection: "row", gap: 14 }}>{button(say("加入会议", "Join"), () => props.go?.(), true)}{later()}{button(say("不加入", "Not joining"), props.enough)}</View>
        </If>
        <Text style={{ fontSize: 13, color: "rgba(255,255,255,0.55)" }}>{props.go ? say("按回车加入，按 Esc 1 分钟后提醒", "Press Return to join, or Esc to be reminded in 1 minute") : say("按回车关闭，按 Esc 1 分钟后提醒", "Press Return to dismiss, or Esc to be reminded in 1 minute")}</Text>
      </View>
    </View>
  );
}
