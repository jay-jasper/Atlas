// Windows 上的设置页。和现成的 `SettingsPage` 一样，只是没有亮度键那一项：Windows 不把亮度键告诉别的应用。
import { Act, BAR, Desk, openInAtlas, page, saveSetting, say, setting, SettingGroup, SettingRow, Shortcuts, Toggle } from "atlas-sdk";
import { Scroll, Text, View } from "nsh";
import { TitleBar } from "nsh/base";

function Switch(props: { id: string; title: string; note: string }) {
  return (
    <SettingRow title={props.title} note={props.note}>
      <Toggle bare label={props.title} value={setting<boolean>(props.id) ?? false} onChange={(on) => void saveSetting(props.id, on)} />
    </SettingRow>
  );
}
export function Prefs() {
  return (
    <Desk>
      <TitleBar style={{ height: BAR, paddingLeft: 98, paddingRight: 16, alignItems: "center" }}>
        <Text role="header" style={{ flex: 1, fontSize: 17, fontWeight: 700, color: page().text }}>{say("设置", "Settings")}</Text>
        <Act title={say("权限和卸载", "Permissions and uninstall")} symbol="arrow.up.forward" onPress={openInAtlas} />
      </TitleBar>
      <Scroll style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 24, paddingTop: 8, paddingBottom: 28, gap: 24 }}>
          <SettingGroup title={say("怎么工作", "How it works")}>
            <Switch id="follow" title={say("外接屏跟着内建屏变亮变暗", "External displays follow the built-in one")} note={say("按比例变。单独调过外接屏，就从调好的样子接着跟。没勾“一起调”的不跟", "Changes in proportion. If you adjust an external display yourself, it carries on from there. Displays without “Together” ticked are left out")} />
            <Switch id="volume" title={say("音量键调显示器的音量", "Volume keys control the display’s volume")} note={say("只在声音从显示器出，而 Windows 只能在电脑里把声音调小时才接管", "Only when sound plays through a display and Windows can only turn it down inside the PC")} />
          </SettingGroup>
          <SettingGroup title={say("快捷键", "Shortcuts")}><Shortcuts /></SettingGroup>
        </View>
      </Scroll>
    </Desk>
  );
}
