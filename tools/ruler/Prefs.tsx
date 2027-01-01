// 标尺的设置：两种单位、框里的几种线，都画出来给用户挑。
import { accent, Act, Desk, fade, Looks, openInAtlas, page, say, saveSetting, setting, SettingGroup, Shortcuts } from "atlas-sdk";
import { type JSX, Scroll, Text, View } from "nsh";
import { TitleBar } from "nsh/base";

const Head = (props: { children: string }) => <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{props.children}</Text>;
const Note = (props: { children: string }) => <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{props.children}</Text>;

/** 一张画着样子的选项，字写在下面。 */
function Card(props: { title: string; on: boolean; choose: () => void; children: JSX.Element }) {
  return (
    <View role="radio" accessibilityLabel={props.title} accessibilityState={{ checked: props.on }} onPress={props.choose} style={{ flex: 1, gap: 7 }}>
      <View style={{ height: 96, borderRadius: 12, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: page().water, boxShadow: props.on ? `0 0 0 2px ${accent()}` : `0 0 0 1px ${fade(page().text, 0.12)}` }}>{props.children}</View>
      <Text style={{ fontSize: 12, textAlign: "center", fontWeight: props.on ? 600 : 400, color: page().text }}>{props.title}</Text>
    </View>
  );
}

export function Prefs() {
  return (
    <Desk>
      <TitleBar style={{ height: 52, paddingLeft: 98, paddingRight: 16, alignItems: "center" }}>
        <Text role="header" style={{ flex: 1, fontSize: 17, fontWeight: 700, color: page().text }}>{say("屏幕标尺设置", "Screen ruler settings")}</Text>
        <Act title={say("权限和卸载", "Permissions and uninstall")} symbol="arrow.up.forward" onPress={openInAtlas} />
      </TitleBar>
      <Scroll style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 24, paddingTop: 6, paddingBottom: 30, gap: 26 }}>
          <Units />
          <Lines />
          <SettingGroup title={say("快捷键", "Shortcuts")}><Shortcuts /></SettingGroup>
          <View style={{ gap: 10 }}><Head>{say("样子", "Look")}</Head><Looks width={118} /></View>
        </View>
      </Scroll>
    </Desk>
  );
}

/** 两个方块中间的空当，同一段用两种单位写。 */
function Units() {
  const now = () => setting<string>("unit") ?? "points";
  const kinds = [{ id: "points", title: () => say("点", "Points"), text: () => say("24 点", "24 pt") }, { id: "pixels", title: () => say("像素", "Pixels"), text: () => say("48 像素", "48 px") }];
  const Block = () => <View style={{ width: 46, height: 52, borderRadius: 8, backgroundColor: fade(page().text, 0.14) }} />;
  const End = () => <View style={{ width: 1.5, height: 12, backgroundColor: accent() }} />;
  return (
    <View style={{ gap: 9 }}>
      <Head>{say("默认单位", "Default unit")}</Head>
      <View role="radiogroup" accessibilityLabel={say("默认单位", "Default unit")} style={{ flexDirection: "row", gap: 12 }}>
        <Each of={kinds} key={(k) => k.id}>
          {(kind) => (
            <Card title={kind().title()} on={now() === kind().id} choose={() => void saveSetting("unit", kind().id)}>
              <View style={{ flexDirection: "row", alignItems: "center" }}>
                <Block />
                <View style={{ width: 70, alignItems: "center", gap: 3 }}>
                  <Text style={{ fontSize: 12, fontWeight: 600, fontVariant: ["tabular-nums"], color: page().text }}>{kind().text()}</Text>
                  <View style={{ width: "100%", flexDirection: "row", alignItems: "center" }}><End /><View style={{ flex: 1, height: 1.5, backgroundColor: accent() }} /><End /></View>
                </View>
                <Block />
              </View>
            </Card>
          )}
        </Each>
      </View>
      <Note>{say("测量时按 P 可随时切换单位。高分辨率屏幕上一个点等于两个像素。点击可将结果留在屏幕上并继续测量，按 Esc 全部清除，双击或按回车复制。", "Press P while measuring to switch. On a Retina display one point is two pixels. Click to keep a measurement on screen and go on, press Esc to clear them all, double-click or press Return to copy.")}</Note>
    </View>
  );
}

/** 一块屏幕，中间是框，框外压暗，和真的画出来一样。 */
function Lines() {
  const now = () => setting<string>("lines") ?? "none";
  const kinds = [{ id: "none", title: () => say("无", "None") }, { id: "thirds", title: () => say("三分线", "Thirds") }, { id: "center", title: () => say("中线", "Center lines") }, { id: "safe", title: () => say("安全区", "Safe area") }];
  const cuts: Record<string, `${number}%`[]> = { thirds: ["33.33%", "66.67%"], center: ["50%"] };
  return (
    <View style={{ gap: 9 }}>
      <Head>{say("框内参考线", "Guides inside the frame")}</Head>
      <View role="radiogroup" accessibilityLabel={say("框内参考线", "Guides inside the frame")} style={{ flexDirection: "row", gap: 12 }}>
        <Each of={kinds} key={(k) => k.id}>
          {(kind) => (
            <Card title={kind().title()} on={now() === kind().id} choose={() => void saveSetting("lines", kind().id)}>
              <View style={{ width: "100%", height: "100%", alignItems: "center", justifyContent: "center", backgroundColor: fade(page().text, 0.3) }}>
                <View style={{ width: "84%", aspectRatio: 16 / 9, borderWidth: 1.5, borderColor: accent(), backgroundColor: page().water }}>
                  <Each of={cuts[kind().id] ?? []}>
                    {(at) => (
                      <>
                        <View style={{ position: "absolute", left: at(), top: 0, bottom: 0, width: 1, backgroundColor: accent() }} />
                        <View style={{ position: "absolute", top: at(), left: 0, right: 0, height: 1, backgroundColor: accent() }} />
                      </>
                    )}
                  </Each>
                  <If when={kind().id === "safe"}><View style={{ position: "absolute", left: "5%", right: "5%", top: "5%", bottom: "5%", borderWidth: 1, borderColor: accent() }} /></If>
                </View>
              </View>
            </Card>
          )}
        </Each>
      </View>
      <Note>{say("运行“显示宽高比参考框”可选择比例。参考框显示时，在这里更改会立即生效。", "Run “Show an aspect ratio frame” to choose a ratio. Change this while a frame is showing and it updates right away.")}</Note>
    </View>
  );
}
