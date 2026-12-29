// 大窗口右上角的一个按钮：换这个工具自己的样子，去它的设置。`DeskBar` 里自带，自己画顶栏的放一个 `<Tune />`。
import { platform, signal, Text, View } from "nsh";
import { Popover } from "nsh/base";
import { Act, fade, page, Symbol } from "./Desk";
import { look, say } from "./host";
import { Looks, openSettings } from "./Settings";

export function Tune() {
  const open = signal(false);
  const Round = (props: { title: string; symbol: string; on?: boolean; onPress?: () => void }) => (
    <View role="button" accessibilityLabel={props.title} accessibilityState={props.on === undefined ? undefined : { expanded: props.on }} onPress={props.onPress} hoverStyle={{ backgroundColor: page().shore }} style={{ width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: props.on ? page().selected : "transparent" }}>
      <If when={platform.os === "macos"} else={<Text style={{ fontSize: 14, color: page().text }}>⋯</Text>}><Symbol name={props.symbol} size={14} color={page().text} /></If>
    </View>
  );
  return (
    <If when={look().looks.length} else={<Round title={say("设置", "Settings")} symbol="gearshape" onPress={openSettings} />}>
      <Popover
        open={open()}
        onOpenChange={(event) => open.set(event.open)}
        placement="bottom"
        align="end"
        offset={6}
        margin={12}
        popupStyle={{ width: 316, borderRadius: 16, overflow: "hidden", backgroundColor: page().water, boxShadow: `0 0 0 1px ${fade(page().text, 0.1)}, 0 16px 44px rgba(0, 0, 0, 0.28)` }}
        trigger={<Round title={say("样子和设置", "Look and settings")} symbol="paintpalette" on={open()} />}
      >
        <TuneBody close={() => open.set(false)} />
      </Popover>
    </If>
  );
}

export function TuneBody(props: { close: () => void }) {
  return (
    <View class={look().font} style={{ padding: 16, gap: 14 }}>
      <Looks />
      <Act title={say("快捷键和设置", "Shortcuts and settings")} symbol="gearshape" onPress={() => { props.close(); openSettings(); }} />
    </View>
  );
}
