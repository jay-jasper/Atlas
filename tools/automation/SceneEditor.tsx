// 改一个场景：左边是“什么时候用”，右边是“变成什么样”。没写的不动。
import { accent, Act, Choices, fade, files, page, perform, say, Segments, Sheet, Symbol, system, Toggle } from "atlas-sdk";
import { Scroll, signal, Text, View } from "nsh";
import { here } from "../shared/paths";
import { Slide } from "../shared/Controls";
import { removeScene, save as keep, sceneOf } from "./director";
import { Apps, appOptions, Head, Network, Pick, Small, Write } from "./parts";
import { type Condition, KINDS, missing, type Scene } from "./scenes";

const scene = signal<Scene | null>(null);
let first = "";
export function editScene(next?: Scene): void {
  const one: Scene = next ?? { id: `scene-${Date.now().toString(36)}`, name: "", on: true, any: false, conditions: [], set: {}, open: [], close: false };
  first = JSON.stringify(one);
  scene.set(one);
}
export const sceneOpen = () => scene() !== null;
export const sceneChanged = () => scene() !== null && JSON.stringify(scene()) !== first;
export const closeScene = () => scene.set(null);
export const sceneName = () => scene()?.name ?? "";
export const nameScene = (name: string) => scene() && scene.set({ ...scene()!, name });

/** 能开关的那几样叫什么。打开场景那几页才问。 */
export const switchNames = signal<{ id: string; name: string }[]>([]);
export const loadNames = () => { if (!switchNames().length) void system.switches().then((all) => switchNames.set(all.filter((one) => one.id !== "wifi" && one.id !== "bluetooth")), (error: unknown) => console.warn(String(error))); };

export function SceneEditor(props: { done: () => void }) {
  const one = () => scene()!;
  const set = (next: Partial<Scene>) => scene.set({ ...one(), ...next });
  const condition = (n: number, next: Partial<Condition>) => set({ conditions: one().conditions.map((c, i) => (i === n ? { ...c, ...next } : c)) });
  const put = (key: string, value: string) => { const { [key]: _, ...rest } = one().set; set({ set: value ? { ...rest, [key]: value } : rest }); };
  const close = () => { closeScene(); props.done(); };
  const save = () => perform(async () => {
    const why = missing(one());
    if (why) throw new Error(why);
    await keep({ ...one(), name: one().name.trim() });
    close();
  });
  const yes = (label: string, c: Condition, n: number, on: string, off: string) => <Choices label={label} value={c.on === false ? "off" : "on"} options={[{ value: "on", title: on }, { value: "off", title: off }]} onChange={(v) => condition(n, { on: v === "on" })} />;
  const detail = (c: Condition, n: number) => {
    switch (c.kind) {
      case "front": case "running": return <Choices label={say("应用", "App")} value={c.apps?.[0] ?? ""} options={appOptions(say("选择应用", "Choose an app"))} onChange={(id) => condition(n, { apps: id ? [id] : [] })} />;
      case "display": return yes(say("外接显示器", "External display"), c, n, say("已连接", "Connected"), say("未连接", "Not connected"));
      case "power": return yes(say("电源", "Power"), c, n, say("已接通电源", "Plugged in"), say("使用电池", "On battery"));
      case "network": return <Network name={c.networkName ?? ""} known={Boolean(c.network)} onName={(networkName) => condition(n, { networkName })} onPick={(network) => condition(n, { network })} />;
      case "time": return (
        <View style={{ gap: 10 }}>
          <View style={{ flexDirection: "row", gap: 10 }}>
            <View style={{ flex: 1 }}><Write testID={`from-${n}`} label={say("从", "From")} value={c.from ?? ""} placeholder="09:00" onChange={(from) => condition(n, { from })} /></View>
            <View style={{ flex: 1 }}><Write testID={`to-${n}`} label={say("到", "To")} value={c.to ?? ""} placeholder="18:00" onChange={(to) => condition(n, { to })} /></View>
          </View>
          <Choices label={say("日期", "Days")} value={c.days ?? "all"} options={[{ value: "all", title: say("每天", "Every day") }, { value: "work", title: say("工作日", "Weekdays") }, { value: "rest", title: say("周末", "Weekends") }]} onChange={(days) => condition(n, { days: days as Condition["days"] })} />
        </View>
      );
    }
  };
  return (
    <If when={scene() !== null}>
      <View style={{ flex: 1 }}>
        <View style={{ flex: 1, paddingHorizontal: 22, gap: 18, flexDirection: "row" }}>
          <Scroll style={{ flex: 1 }}>
            <View style={{ paddingBottom: 20, gap: 12 }}>
              <View style={{ minHeight: 28, gap: 10, flexDirection: "row", alignItems: "center" }}>
                <View style={{ flex: 1 }}><Head>{say("切换条件", "When")}</Head></View>
                <If when={one().conditions.length > 1}><Segments label={say("条件关系", "Match")} value={one().any ? "any" : "all"} options={[{ value: "all", title: say("全部满足", "All of these") }, { value: "any", title: say("任一满足", "Any of these") }]} onChange={(v) => set({ any: v === "any" })} /></If>
              </View>
              <Each of={one().conditions.map((_, n) => n)}>
                {(n) => (
                  <If when={one().conditions[n()]}>
                    <Sheet style={{ padding: 14, gap: 10 }}>
                      <View style={{ gap: 8, flexDirection: "row", alignItems: "center" }}>
                        <Symbol name={KINDS.find((k) => k.value === one().conditions[n()]?.kind)?.symbol ?? "circle"} size={13} color={accent()} />
                        <Text style={{ flex: 1, fontSize: 13, fontWeight: 600, color: page().text }}>{KINDS.find((k) => k.value === one().conditions[n()]?.kind)?.title ?? ""}</Text>
                        <Act bare symbol="xmark" title={say("移除", "Remove")} onPress={() => set({ conditions: one().conditions.filter((_, i) => i !== n()) })} />
                      </View>
                      <Each of={[one().conditions[n()]!]} key={(c) => c.kind}>{(c) => <View>{detail(c(), n())}</View>}</Each>
                    </Sheet>
                  </If>
                )}
              </Each>
              <Small>{one().conditions.length ? say("继续添加", "Add another") : say("选择一个条件。不添加则只能手动切换", "Choose a condition. Without one, you switch to this scene manually")}</Small>
              <Pick label={say("添加条件", "Add condition")} value="" options={KINDS as { value: string; title: string; symbol: string }[]} onChange={(kind) => set({ conditions: [...one().conditions, { kind: kind as Condition["kind"] }] })} />
            </View>
          </Scroll>
          <Scroll style={{ flex: 1 }}>
            <View style={{ paddingBottom: 20, gap: 12 }}>
              <View style={{ minHeight: 28, justifyContent: "center" }}><Head>{say("更改的设置", "What changes")}</Head></View>
              <Sheet style={{ paddingHorizontal: 14, paddingVertical: 4 }}>
                <Each of={switchNames()} key={(k) => k.id}>
                  {(k) => (
                    <View style={{ minHeight: 40, gap: 12, flexDirection: "row", alignItems: "center" }}>
                      <Text style={{ flex: 1, fontSize: 13, fontWeight: one().set[k().id] ? 600 : 400, color: page().text }}>{k().name}</Text>
                      <Segments label={k().name} value={one().set[k().id] ?? ""} options={[{ value: "", title: say("不更改", "No change") }, { value: "on", title: say("开", "On") }, { value: "off", title: say("关", "Off") }]} onChange={(v) => put(k().id, v)} />
                    </View>
                  )}
                </Each>
                <View style={{ minHeight: 40, gap: 12, flexDirection: "row", alignItems: "center" }}>
                  <Text style={{ width: 90, fontSize: 13, color: page().text }}>{say("音量", "Volume")}</Text>
                  <View style={{ flex: 1 }}><If when={one().set.volume !== undefined}><Slide value={Number(one().set.volume ?? 0) / 100} step={0.05} label={say("音量", "Volume")} onChange={(x) => put("volume", String(Math.round(x * 100)))} /></If></View>
                  <Text style={{ width: 42, textAlign: "right", fontSize: 12, fontVariant: ["tabular-nums"], color: page().sub }}>{one().set.volume !== undefined ? `${one().set.volume}%` : say("不更改", "No change")}</Text>
                  <Toggle bare label={say("更改音量", "Set the volume")} value={one().set.volume !== undefined} onChange={(on) => put("volume", on ? "30" : "")} />
                </View>
                <View style={{ minHeight: 44, gap: 10, flexDirection: "row", alignItems: "center" }}>
                  <Text style={{ width: 90, fontSize: 13, color: page().text }}>{say("墙纸", "Wallpaper")}</Text>
                  <Text style={{ flex: 1, fontSize: 12, textAlign: "right", numberOfLines: 1, color: page().sub }}>{one().set.wallpaper ? here.nameOf(one().set.wallpaper!) : say("不更改", "No change")}</Text>
                  <If when={one().set.wallpaper}><Act bare symbol="xmark" title={say("不更改墙纸", "Don’t change the wallpaper")} onPress={() => put("wallpaper", "")} /></If>
                  <Act title={say("选择墙纸…", "Choose wallpaper…")} onPress={() => files.pick({ types: ["jpg", "jpeg", "png", "heic"] }).then(([path]) => path && put("wallpaper", path))} />
                </View>
              </Sheet>
              <Sheet style={{ padding: 14, gap: 10 }}>
                <Text style={{ fontSize: 13, color: page().text }}>{say("打开这些应用", "Open these apps")}</Text>
                <Apps label={say("打开应用", "Open apps")} add={say("添加应用", "Add app")} ids={one().open} onChange={(open) => set({ open })} />
                <If when={one().open.length}><Toggle label={say("离开时退出这些应用", "Quit these apps when leaving")} note={say("原本已打开的应用不会退出", "Apps that were already open stay open")} value={one().close} onChange={(on) => set({ close: on })} /></If>
              </Sheet>
              <View style={{ paddingHorizontal: 14, paddingVertical: 10, gap: 9, borderRadius: 12, flexDirection: "row", backgroundColor: fade(accent(), 0.1) }}>
                <Symbol name="arrow.uturn.backward" size={12} color={accent()} />
                <Text style={{ flex: 1, fontSize: 12, lineHeight: 17, color: page().text }}>{say("离开场景时自动恢复原有设置。期间你手动更改过的设置会保留", "Settings are restored when the scene ends, except those you changed yourself in the meantime")}</Text>
              </View>
            </View>
          </Scroll>
        </View>
        <View style={{ height: 56, paddingHorizontal: 22, gap: 8, flexDirection: "row", alignItems: "center", borderTopWidth: 1, borderColor: page().shore }}>
          <If when={sceneOf(one().id)}>{(old) => <Act symbol="trash" title={say("删除", "Delete")} onPress={() => perform(async () => { if (await removeScene(old())) close(); })} />}</If>
          <View style={{ flex: 1 }} />
          <Act title={say("取消", "Cancel")} onPress={close} />
          <Act strong title={say("保存", "Save")} onPress={save} />
        </View>
      </View>
    </If>
  );
}
export const isNewScene = () => !sceneOf(scene()?.id);
