import { accent, Button, colors, commands, fade, menuBar, perform, say, setChrome, tool } from "atlas-sdk";
import { resource, Scroll, Text, View } from "nsh";
import { Check, Slide } from "../shared/Controls";
import { parseKeys, showKeys } from "../shared/keys";
import { keepBar } from "./bar";
import { all, apart, change, deep, dimmed, group, join, keep, level, look, nameOf, nudge, percent, restore, together, trouble, type What, watch } from "./desk";
import { Glance } from "./Glance";

function Line(props: { name: string; label: string; value: number; onChange: (value: number) => void }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
      <Text style={{ width: 70, fontSize: 13, color: colors().sub }}>{props.name}</Text>
      <Slide label={props.label} value={props.value} onChange={props.onChange} />
      <Text style={{ width: 40, fontSize: 13, textAlign: "right", fontVariant: ["tabular-nums"], color: colors().text }}>{percent(props.value)}</Text>
    </View>
  );
}
function Show() {
  watch();
  setChrome({ search: false, title: say("显示器控制", "Displays"), actions: [{ title: say("重新查找", "Look again"), shortcut: "mod+r", run: look }, { title: say("恢复亮度", "Restore brightness"), run: restore }] });
  const several = () => (all() ?? []).length > 1;
  const keys = resource(() => commands.hotkeys().catch(() => []));
  const key = () => { const combo = parseKeys(keys()?.find((one) => one.id === "restore")?.keys ?? ""); return combo ? showKeys(combo) : ""; };
  const lines = (): What[] => ["light", "dark", "contrast", "volume"];
  return (
    <If when={all()?.length} else={
      <View accessibilityLiveRegion="polite" style={{ flex: 1, padding: 32, gap: 6, alignItems: "center", justifyContent: "center" }}>
        <Text style={{ fontSize: 15, fontWeight: 600, color: colors().text }}>{trouble() ? say("无法控制显示器", "Can’t control your displays") : all() ? say("未找到显示器", "No displays found") : say("正在连接显示器", "Contacting your displays")}</Text>
        <Text style={{ fontSize: 13, lineHeight: 19, textAlign: "center", color: colors().sub }}>{trouble() || (all() ? say("连接显示器后，按 ⌘R 重新查找", "Connect one, then press ⌘R to look again") : say("部分显示器响应较慢，可能需要几秒", "Some take a few seconds to respond"))}</Text>
      </View>
    }>
    <Scroll style={{ flex: 1 }}>
      <View style={{ padding: 20, gap: 22 }}>
        <If when={several() && group().length > 1}>
          <View style={{ marginHorizontal: -12, paddingHorizontal: 12, paddingVertical: 11, borderRadius: 12, backgroundColor: fade(accent(), 0.12) }}>
            <Line name={say("同步调节", "Together")} label={say("同时调节所有显示器的亮度", "Brightness of all displays together")} value={level()} onChange={together} />
          </View>
        </If>
        <Each of={all() ?? []} key={(d) => d.key}>
          {(d) => (
            <View style={{ gap: 8 }}>
              <View style={{ minHeight: 20, gap: 12, flexDirection: "row", alignItems: "center" }}>
                <Text style={{ flex: 1, fontSize: 15, fontWeight: 600, numberOfLines: 1, color: colors().text }}>{d().name}</Text>
                <If when={several()}>
                  <View style={{ gap: 7, flexDirection: "row", alignItems: "center" }}>
                    <Check on={!apart().includes(d().key)} label={say(`同步调节 ${d().name}`, `Adjust ${d().name} together`)} onChange={(on) => void perform(() => join(d(), on))} />
                    <Text style={{ fontSize: 13, color: colors().sub }}>{say("同步调节", "Together")}</Text>
                  </View>
                </If>
              </View>
              <Each of={lines().filter((what) => (what === "dark" ? deep(d()) : d().values[what] !== undefined))} key={(what) => what}>
                {(what) => <Line name={nameOf(what())} label={`${d().name} ${nameOf(what())}`} value={d().values[what()] ?? 0} onChange={(value) => change(d(), what(), value)} />}
              </Each>
              <If when={d().how === "soft"}><Text style={{ fontSize: 13, lineHeight: 19, color: colors().sub }}>{say("此显示器不支持由电脑控制，只能调暗画面，背光不会变暗。请检查显示器菜单中的 DDC/CI 是否已打开，部分转接头也可能不支持。", "This display doesn’t accept control from your Mac, so the picture gets darker but the backlight doesn’t. Check that DDC/CI is on in its menu. Some adapters block it too.")}</Text></If>
            </View>
          )}
        </Each>
        <If when={all()?.some(dimmed)}>
          <View style={{ gap: 14, flexDirection: "row", alignItems: "center" }}>
            <Text style={{ flex: 1, fontSize: 13, lineHeight: 19, color: colors().sub }}>{key() ? say(`看不清屏幕时，按 ${key()} 可立即恢复`, `If you can’t see the screen well, press ${key()} to restore it`) : say("为“恢复亮度”设置快捷键，看不清屏幕时可立即恢复", "Set a shortcut for “Restore brightness” so you can restore it when you can’t see the screen well")}</Text>
            <Button title={say("恢复亮度", "Restore brightness")} onPress={() => void perform(restore)} />
          </View>
        </If>
      </View>
    </Scroll>
    </If>
  );
}
menuBar.panel(() => <Glance />, { width: 320 });
tool({ show: { view: () => <Show /> }, brighter: { run: () => nudge(true) }, dimmer: { run: () => nudge(false) }, restore: { run: restore } }, () => {
  keep();
  keepBar();
});
