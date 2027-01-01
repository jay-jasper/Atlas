import { Choices, colors, openCommand, openWindow, say, setChrome, tool, widget } from "atlas-sdk";
import { keepBar } from "./bar";
import { Image, Scroll, Text, View } from "nsh";
import { Check, Slide } from "../shared/Controls";
import { Desk } from "./Mixer";
import { apps, change, connect, mac, MOST, of, outputs, percent, resetAll, toggleMic, tooOld, watchApps } from "./sound";

/** 系统的下拉菜单按最长的一项定宽，名字太长会把推子挤没。 */
const short = (name: string) => (name.length > 17 ? `${name.slice(0, 16)}…` : name);
/** 面板里只调应用：打几个字就到，不用开窗口。 */
function Apps() {
  watchApps();
  setChrome({ search: false, title: say("应用音量", "App volume"), actions: [{ title: say("全部还原", "Reset all"), shortcut: "mod+r", run: resetAll }, { title: say("打开调音台", "Open the mixer"), shortcut: "mod+o", run: () => openCommand("show") }] });
  const list = () => [...apps()].sort((a, b) => Number(b.playing) - Number(a.playing));
  const small = { fontSize: 12, lineHeight: 18, color: colors().sub } as const;
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ padding: 20, gap: 18 }}>
        <Text style={small}>{say("未调节过的应用不受影响。Atlas 退出后，声音立即恢复原样。", "Apps you haven’t adjusted aren’t affected. When Atlas quits, all sound returns to normal.")}</Text>
        <Each of={list()} key={(a) => a.id}>
          {(a) => (
            <View style={{ gap: 4 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                <Image src={a().icon} style={{ width: 24, height: 24 }} accessibilityLabel="" />
                <Text style={{ width: 130, fontSize: 14, color: colors().text, numberOfLines: 1 }}>{a().name}</Text>
                <View style={{ flex: 1 }}><Slide value={of(a().id).volume / MOST} label={say(`${a().name} 的音量`, `${a().name} volume`)} onChange={(v) => void change(a().id, { volume: v * MOST })} /></View>
                <Text style={{ width: 44, fontSize: 13, textAlign: "right", color: colors().sub }}>{percent(of(a().id).volume)}</Text>
                <Check on={of(a().id).muted} label={say(`${a().name} 静音`, `Mute ${a().name}`)} onChange={(muted) => void change(a().id, { muted })} />
                <If when={mac}><Choices label={say(`${a().name} 的输出设备`, `${a().name} output`)} value={of(a().id).device} options={[{ value: "", title: say("跟随系统", "System output") }, ...outputs().map((d) => ({ value: d.id, title: short(d.name) }))]} onChange={(device) => void change(a().id, { device })} /></If>
              </View>
              <If when={a().failed}>{(why) => <Text style={small}>{why()}</Text>}</If>
            </View>
          )}
        </Each>
        <If when={!list().length}><Text style={small}>{tooOld() ? say("需要 macOS 14.2 或更高版本", "Needs macOS 14.2 or later") : say("没有应用正在使用声音。播放音乐后，应用会显示在这里。", "No apps are using sound. Play something and it appears here.")}</Text></If>
      </View>
    </Scroll>
  );
}

widget.onPick((id) => (id === "mic" ? toggleMic() : id && id !== "show" ? change(id, { muted: !of(id).muted }) : openCommand("show")));
tool(
  {
    show: { window: { title: () => say("声音中心", "Sound control"), width: 1000, height: 700, minWidth: 900, minHeight: 520, view: (input) => <Desk settings={input.id === "settings"} /> } },
    mic: { run: toggleMic },
    apps: { view: () => <Apps /> },
  },
  () => {
    keepBar();
    void connect();
  },
  undefined,
  () => openWindow("show", { id: "settings" }),
);
