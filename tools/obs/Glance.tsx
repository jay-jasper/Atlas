// 点菜单栏图标开的小窗：在不在录、在不在播，下面是场景，点一个就切过去。开着才连 OBS。
import { Act, fade, menuBar, openCommand, page, perform, say } from "atlas-sdk";
import { cleanup, Scroll, signal, Text, View } from "nsh";
import { clock } from "../shared/units";
import type { Output } from "./link";
import { connect, now, record, seconds, show, stream, watch, why } from "./remote";

const ROW = 34;
const MOST = 8;
const RED = "#E5484D";
export function Glance() {
  cleanup(watch());
  const at = signal(Date.now());
  const timer = setInterval(() => at.set(Date.now()), 1000);
  cleanup(() => clearInterval(timer));
  const small = () => ({ fontSize: 12, lineHeight: 17, color: page().sub }) as const;
  const scenes = () => now().scenes ?? [];
  const line = (title: string, one: () => Output | undefined, paused: string, [go, stop]: [string, string], run: () => unknown) => (
    <View role="group" accessibilityLabel={title} style={{ minHeight: 36, paddingHorizontal: 10, gap: 9, flexDirection: "row", alignItems: "center" }}>
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: one()?.on && !one()!.paused ? RED : fade(page().text, 0.2) }} />
      <Text style={{ flex: 1, fontSize: 13, fontWeight: 600, color: page().text }}>{title}</Text>
      <Text style={{ ...small(), fontVariant: ["tabular-nums"] }}>{one()?.on ? [one()!.paused ? paused : "", clock(seconds(one()!, now().at, at()))].filter(Boolean).join(" ") : say("未开始", "Off")}</Text>
      <Act title={one()?.on ? stop : go} onPress={() => perform(run)} />
    </View>
  );
  return (
    <View style={{ padding: 8, gap: 4 }}>
      <If when={now().state === "connected"} else={
        <View style={{ padding: 10, gap: 12 }}>
          <Text role="status" style={{ fontSize: 13, lineHeight: 19, color: page().text }}>{why(now().state) || why("connecting")}</Text>
          <If when={!["idle", "connecting"].includes(now().state)}>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Act title={say("重试", "Try again")} onPress={() => perform(() => connect(true))} />
              <Act title={say("连接设置…", "Connection settings…")} onPress={() => { openCommand("setup"); menuBar.close(); }} />
            </View>
          </If>
        </View>
      }>
        {line(say("录制", "Recording"), () => now().record, say("已暂停", "Paused"), [say("开始", "Start"), say("停止", "Stop")], record)}
        {line(say("直播", "Streaming"), () => now().stream, say("正在重新连接", "Reconnecting"), [say("开始…", "Go live…"), say("停止…", "Stop…")], stream)}
        <View style={{ height: 1, marginVertical: 4, marginHorizontal: 10, backgroundColor: fade(page().text, 0.1) }} />
        <If when={scenes().length} else={<Text style={{ ...small(), padding: 10 }}>{say("OBS 中没有场景", "No scenes in OBS")}</Text>}>
          <Scroll style={{ height: Math.min(scenes().length, MOST) * ROW }}>
            <Each of={scenes()} key={(name) => name}>
              {(name) => (
                <View role="button" accessibilityLabel={name()} onPress={() => void perform(() => show(name()))} hoverStyle={{ backgroundColor: page().selected }} style={{ height: ROW, paddingHorizontal: 10, gap: 8, borderRadius: 8, flexDirection: "row", alignItems: "center" }}>
                  <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: page().text }}>{name()}</Text>
                  <Text style={small()}>{name() === now().current ? say("正在使用", "Current") : ""}</Text>
                </View>
              )}
            </Each>
          </Scroll>
        </If>
      </If>
    </View>
  );
}
