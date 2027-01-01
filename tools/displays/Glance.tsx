// 点菜单栏图标打开的小窗：每块屏一条亮度，有音量的再一条音量。对比度不常调，在“更多”里。
import { Act, menuBar, openCommand, page, perform, say } from "atlas-sdk";
import { Scroll, Text, View } from "nsh";
import { Slide } from "../shared/Controls";
import { all, change, deep, dimmed, group, level, look, nameOf, percent, restore, together, trouble, type What, watch } from "./desk";

function Row(props: { name: string; label: string; value: number; onChange: (value: number) => void }) {
  return (
    <View style={{ height: 24, gap: 10, flexDirection: "row", alignItems: "center" }}>
      <Text style={{ width: 62, fontSize: 12, numberOfLines: 1, color: page().sub }}>{props.name}</Text>
      <Slide label={props.label} value={props.value} onChange={props.onChange} />
      <Text style={{ width: 36, fontSize: 12, textAlign: "right", fontVariant: ["tabular-nums"], color: page().text }}>{percent(props.value)}</Text>
    </View>
  );
}
export function Glance() {
  watch();
  const rows = (): What[] => ["light", "dark", "volume"];
  return (
    <View style={{ padding: 14, gap: 12 }}>
      <If when={all()?.length} else={
        <View accessibilityLiveRegion="polite" style={{ paddingVertical: 10, gap: 12, alignItems: "center" }}>
          <Text style={{ fontSize: 13, lineHeight: 19, textAlign: "center", color: page().sub }}>{trouble() || (all() ? say("未找到显示器", "No displays found") : say("正在连接显示器，可能需要几秒", "Contacting your displays. This can take a few seconds"))}</Text>
          <If when={trouble() || all()}><Act title={say("重新查找", "Look again")} onPress={() => perform(look)} /></If>
        </View>
      }>
        <Scroll style={{ maxHeight: 420 }}>
          <View style={{ gap: 12 }}>
            <If when={group().length > 1}><Row name={say("同步调节", "Together")} label={say("同时调节所有显示器的亮度", "Brightness of all displays together")} value={level()} onChange={together} /></If>
            <Each of={all() ?? []} key={(d) => d.key}>
              {(d) => (
                <View role="group" accessibilityLabel={d().name} style={{ gap: 2 }}>
                  <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: 600, numberOfLines: 1, color: page().text }}>{d().name}</Text>
                  <Each of={rows().filter((what) => (what === "dark" ? deep(d()) : d().values[what] !== undefined))} key={(what) => what}>
                    {(what) => <Row name={nameOf(what())} label={`${d().name} ${nameOf(what())}`} value={d().values[what()] ?? 0} onChange={(value) => change(d(), what(), value)} />}
                  </Each>
                </View>
              )}
            </Each>
          </View>
        </Scroll>
        <View style={{ gap: 8, flexDirection: "row", justifyContent: "flex-end" }}>
          <If when={all()?.some(dimmed)}><Act title={say("恢复亮度", "Restore brightness")} onPress={() => perform(restore)} /></If>
          <Act title={say("更多…", "More…")} onPress={() => { void openCommand("show"); menuBar.close(); }} />
        </View>
      </If>
    </View>
  );
}
