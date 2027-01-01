// 计时自己的设置：菜单栏写成什么样、专注的一轮画成一条，数字改了马上看到。
import { accent, Act, Desk, fade, Looks, menuBar, openInAtlas, page, say, saveSetting, setting, SettingGroup, SettingRow, Sheet, Shortcuts, Toggle } from "atlas-sdk";
import { platform, Scroll, Text, View } from "nsh";
import { TitleBar } from "nsh/base";
import { lengths } from "./focus";

const Head = (props: { children: string }) => <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{props.children}</Text>;

export function Prefs() {
  return (
    <Desk>
      <TitleBar style={{ height: 52, paddingLeft: 98, paddingRight: 16, alignItems: "center" }}>
        <Text role="header" style={{ flex: 1, fontSize: 17, fontWeight: 700, color: page().text }}>{say("计时设置", "Timers settings")}</Text>
        <Act title={say("权限和卸载", "Permissions and uninstall")} symbol="arrow.up.forward" onPress={openInAtlas} />
      </TitleBar>
      <Scroll style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 24, paddingTop: 6, paddingBottom: 30, gap: 26 }}>
          <Round />
          <If when={platform.os === "macos"}><Bar /></If>
          <SettingGroup title={say("快捷键", "Shortcuts")}><Shortcuts /></SettingGroup>
          <View style={{ gap: 10 }}><Head>{say("样式", "Look")}</Head><Looks width={118} /></View>
        </View>
      </Scroll>
    </Desk>
  );
}

/** 减、数字、加。 */
function Steps(props: { label: string; id: string; value: number; unit: string; by?: number; least: number; most: number }) {
  const set = (next: number) => void saveSetting(props.id, Math.min(props.most, Math.max(props.least, next)));
  const by = () => props.by ?? 1;
  const button = (sign: string, name: string, next: () => number, off: () => boolean) => (
    <View role="button" accessibilityLabel={`${name}${say("，", ", ")}${props.label}`} disabled={off()} disabledStyle={{ opacity: 0.4 }} onPress={() => set(next())} hoverStyle={{ backgroundColor: page().shore }} style={{ width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: page().selected }}><Text style={{ fontSize: 16, lineHeight: 20, color: page().text }}>{sign}</Text></View>
  );
  // 先落到整数格上，7 减 5 是 5，不是 2
  const down = () => (Math.ceil(props.value / by()) - 1) * by();
  const up = () => (Math.floor(props.value / by()) + 1) * by();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      {button("−", say("减少", "Decrease"), down, () => props.value <= props.least)}
      <Text style={{ minWidth: 66, textAlign: "center", fontSize: 13, fontVariant: ["tabular-nums"], color: page().text }}>{`${props.value} ${props.unit}`}</Text>
      {button("+", say("增加", "Increase"), up, () => props.value >= props.most)}
    </View>
  );
}

/** 一轮：几段专注夹着休息，照真的长短画。 */
function Round() {
  const min = (ms: number) => Math.round(ms / 60_000);
  const parts = () => Array.from({ length: lengths().every }, (_, i) => [{ work: true, ms: lengths().work }, { work: false, ms: i === lengths().every - 1 ? lengths().long : lengths().short }]).flat();
  const all = () => parts().reduce((sum, p) => sum + p.ms, 0);
  const unit = () => say("分钟", "min");
  return (
    <View style={{ gap: 8 }}>
      <Head>{say("专注", "Focus")}</Head>
      <Sheet style={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: 4, gap: 8 }}>
        <View accessible accessibilityLabel={say(`每轮 ${lengths().every} 次，共 ${min(all())} 分钟`, `A round of ${lengths().every} takes ${min(all())} minutes`)} style={{ height: 34, gap: 3, flexDirection: "row" }}>
          <Each of={parts()} key="index">
            {(p) => <View style={{ flexGrow: p().ms, flexBasis: 0, minWidth: 3, borderRadius: 7, backgroundColor: p().work ? accent() : fade(accent(), 0.25) }} />}
          </Each>
        </View>
        <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{say(`深色为专注，浅色为休息。完成一轮需要 ${Math.floor(min(all()) / 60)} 小时 ${min(all()) % 60} 分钟`, `Solid is focus, faint is break. A full round takes ${Math.floor(min(all()) / 60)} h ${min(all()) % 60} min`)}</Text>
        <View>
          <SettingRow title={say("专注", "Focus")}><Steps label={say("专注", "Focus")} id="work" value={min(lengths().work)} unit={unit()} by={5} least={5} most={180} /></SettingRow>
          <SettingRow title={say("休息", "Break")}><Steps label={say("休息", "Break")} id="short" value={min(lengths().short)} unit={unit()} least={1} most={60} /></SettingRow>
          <SettingRow title={say("长休息", "Long break")}><Steps label={say("长休息", "Long break")} id="long" value={min(lengths().long)} unit={unit()} by={5} least={5} most={120} /></SettingRow>
          <SettingRow title={say("长休息前专注", "Long break after")}><Steps label={say("长休息前专注", "Long break after")} id="every" value={lengths().every} unit={say("次", "")} least={1} most={8} /></SettingRow>
          <SettingRow title={say("时间到后自动开始下一段", "Start the next one automatically")} note={say("关闭后，会在下一段开始前等待你点击“开始”", "When off, the next one waits until you click Start")}><Toggle bare label={say("时间到后自动开始下一段", "Start the next one automatically")} value={setting("auto") !== false} onChange={(next) => void saveSetting("auto", next)} /></SettingRow>
        </View>
      </Sheet>
    </View>
  );
}

/** 菜单栏的示意，写到秒和只写分钟各一条，点了就换。 */
function Bar() {
  const kinds = [{ on: true, text: "24:31" }, { on: false, text: say("25 分钟", "25 min") }];
  const now = () => setting("seconds") !== false;
  return (
    <View style={{ gap: 8 }}>
      <Head>{say("菜单栏显示", "In the menu bar")}</Head>
      <View role="radiogroup" accessibilityLabel={say("菜单栏显示", "In the menu bar")} style={{ flexDirection: "row", gap: 12 }}>
        <Each of={kinds} key={(k) => k.text}>
          {(kind) => {
            const mine = () => now() === kind().on;
            const title = () => (kind().on ? say("秒", "Seconds") : say("仅分钟", "Minutes only"));
            return (
              <View role="radio" accessibilityLabel={title()} accessibilityState={{ checked: mine() }} onPress={() => void saveSetting("seconds", kind().on)} style={{ flex: 1, gap: 7 }}>
                <View style={{ height: 54, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: page().water, boxShadow: mine() ? `0 0 0 2px ${accent()}` : `0 0 0 1px ${fade(page().text, 0.1)}` }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <View style={{ width: 5, height: 15, borderRadius: 2, justifyContent: "flex-end", backgroundColor: fade(page().text, 0.2) }}><View style={{ height: 11, borderRadius: 2, backgroundColor: page().text }} /></View>
                    <Text style={{ fontSize: 14, fontWeight: 500, fontVariant: ["tabular-nums"], color: page().text }}>{kind().text}</Text>
                  </View>
                </View>
                <Text style={{ fontSize: 12, textAlign: "center", fontWeight: mine() ? 600 : 400, color: page().text }}>{title()}</Text>
              </View>
            );
          }}
        </Each>
      </View>
      <If when={!menuBar.on()}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}><Text style={{ flex: 1, fontSize: 12, lineHeight: 17, color: page().sub }}>{say("图标尚未添加到菜单栏，可在 Atlas 的“工具”页面添加", "The icon isn’t in your menu bar. You can add it on the Tools page in Atlas")}</Text><Act title={say("前往添加", "Go to Tools")} onPress={openInAtlas} /></View>
      </If>
    </View>
  );
}
