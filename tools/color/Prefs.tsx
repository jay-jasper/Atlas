// 颜色的设置：拿最近取的那个颜色当样品，每种写法都写给你看，点哪种就复制成哪种。
import { accent, Act, Desk, fade, inkOn, Looks, openInAtlas, page, say, saveSetting, setting, SettingGroup, Sheet, Shortcuts } from "atlas-sdk";
import { Scroll, Text, View } from "nsh";
import { TitleBar } from "nsh/base";
import { FORMATS, hex, judge, picked, written } from "./store";

const Head = (props: { children: string }) => <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{props.children}</Text>;

export function Prefs() {
  const sample = () => picked()[0] ?? "#ff8800";
  return (
    <Desk>
      <TitleBar style={{ height: 52, paddingLeft: 98, paddingRight: 16, alignItems: "center" }}>
        <Text role="header" style={{ flex: 1, fontSize: 17, fontWeight: 700, color: page().text }}>{say("颜色设置", "Color settings")}</Text>
        <Act title={say("权限和卸载", "Permissions and uninstall")} symbol="arrow.up.forward" onPress={openInAtlas} />
      </TitleBar>
      <Scroll style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 24, paddingTop: 6, paddingBottom: 30, gap: 26 }}>
          <View style={{ gap: 8 }}>
            <Head>{say("复制格式", "Copy format")}</Head>
            <Sheet>
              <View style={{ height: 96, padding: 16, justifyContent: "flex-end", backgroundColor: hex(sample()) }}><Text style={{ fontSize: 18, fontWeight: 700, numberOfLines: 1, color: inkOn(judge(sample(), "#fff")!.front) }}>{written(sample())}</Text></View>
              <View role="radiogroup" accessibilityLabel={say("复制格式", "Copy format")} style={{ padding: 6 }}>
                <Each of={FORMATS}>
                  {(name) => {
                    const on = () => (setting<string>("format") ?? "HEX") === name();
                    return (
                      <View role="radio" accessibilityLabel={name()} accessibilityState={{ checked: on() }} onPress={() => void saveSetting("format", name())} hoverStyle={{ backgroundColor: page().selected }} style={{ minHeight: 34, paddingHorizontal: 10, gap: 10, borderRadius: 9, flexDirection: "row", alignItems: "center" }}>
                        <View style={{ width: 16, height: 16, borderRadius: 8, borderWidth: on() ? 5 : 1.5, borderColor: on() ? accent() : fade(page().sub, 0.7) }} />
                        <Text style={{ width: 84, fontSize: 13, fontWeight: on() ? 600 : 400, color: page().text }}>{name()}</Text>
                        <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{written(sample(), name())}</Text>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </Sheet>
          </View>
          <SettingGroup title={say("快捷键", "Shortcuts")}><Shortcuts /></SettingGroup>
          <View style={{ gap: 10 }}><Head>{say("样式", "Look")}</Head><Looks width={118} /></View>
        </View>
      </Scroll>
    </Desk>
  );
}
