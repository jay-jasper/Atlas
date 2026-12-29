// 窗口管理的“手感”：左边一块真比例的屏幕，拉间距马上看到；右边是每种摆法的小图，点一下开关。
import { accent, AppsSetting, fade, type FrontWindow, page, say, saveSetting, Segments, setting, SettingGroup, Shortcuts, SideHead, Symbol, Toggle } from "atlas-sdk";
import { type JSX, Scroll, signal, Text, View, type ViewStyle } from "nsh";
import { Slider } from "nsh/base";

const EDGE = 30;
const OFTEN = ["left", "right", "fill", "center", "restore", "next-screen", "grid", "tile"];
const KEYS = [["off", "不用", "Off"], ["cmd+ctrl", "⌃⌘", "⌃⌘"], ["cmd+alt", "⌥⌘", "⌥⌘"], ["ctrl+shift", "⌃⇧", "⌃⇧"]] as const;
const AGAIN: Record<string, () => string> = {
  size: () => say("半屏会依次变成二分之一、三分之二、三分之一", "Halves go to one half, two thirds, then one third"),
  screen: () => say("摆法不变，搬到下一块屏幕。只有一块屏时不动", "Keeps the same place on the next display. Does nothing with one display"),
  same: () => say("按多少次都是同一个位置", "Always the same place"),
};
type Gesture = "edge" | "throw" | "assist" | "link" | "swipe";

export function Feel(props: { screen: FrontWindow["screens"][number] }) {
  const size = signal({ width: 600, height: 400 });
  /** 正拖着的先画出来，松手才存。 */
  const gap = signal(Number(setting("gap")) || 0);
  const margin = signal(Number(setting("margin")) || 0);
  const scale = () => Math.max(0.05, Math.min((size().width - EDGE * 2) / props.screen.frame[2], (size().height - EDGE * 2) / props.screen.frame[3]));
  const wide = () => props.screen.frame[2] * scale();
  const tall = () => props.screen.frame[3] * scale();
  const bar = () => (props.screen.area[1] - props.screen.frame[1]) * scale();
  const half = () => (wide() - (margin() * 2 + gap()) * scale()) / 2;
  const mock = (left: number, strong: boolean): JSX.Element => (
    <View style={{ position: "absolute", left, top: bar() + margin() * scale(), width: half(), height: tall() - bar() - margin() * 2 * scale(), padding: 12, gap: 8, borderRadius: 8, backgroundColor: page().water, boxShadow: `0 0 0 ${strong ? 2 : 1}px ${strong ? accent() : fade(page().text, 0.14)}, 0 6px 18px rgba(0, 0, 0, 0.12)` }}>
      <View style={{ flexDirection: "row", gap: 5, marginBottom: 8 }}><Each of={[1, 2, 3]}>{() => <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: strong ? accent() : fade(page().text, 0.22) }} />}</Each></View>
      <Each of={["72%", "90%", "58%", "80%"] as const} key="index">{(width) => <View style={{ width: width(), height: 6, borderRadius: 3, backgroundColor: strong ? fade(accent(), 0.35) : fade(page().text, 0.12) }} />}</Each>
    </View>
  );
  return (
    <View style={{ flex: 1, flexDirection: "row", borderTopWidth: 1, borderColor: page().shore }}>
      <View style={{ flex: 1 }}>
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }} onLayout={({ bounds }) => size.set(bounds.size)}>
          <View accessible accessibilityLabel={say(`两个窗口并排，中间留 ${gap()} 点，离屏幕边 ${margin()} 点`, `Two windows side by side, ${gap()} points apart and ${margin()} from the edges`)} style={{ width: wide(), height: tall(), borderRadius: 12, overflow: "hidden", backgroundColor: page().shore, boxShadow: `0 0 0 6px ${fade(page().text, 0.8)}, 0 18px 40px rgba(0, 0, 0, 0.2)` }}>
            <View style={{ position: "absolute", left: 0, right: 0, top: 0, height: bar(), backgroundColor: fade(page().text, 0.1) }} />
            {mock(margin() * scale(), true)}
            {mock(wide() - margin() * scale() - half(), false)}
          </View>
        </View>
        <View style={{ paddingHorizontal: 30, paddingBottom: 24, gap: 6 }}>
          <Dial label={say("窗口之间", "Between windows")} most={40} value={gap()} move={gap.set} done={(n) => void saveSetting("gap", n)} />
          <Dial label={say("离屏幕边", "From the edges")} most={80} value={margin()} move={margin.set} done={(n) => void saveSetting("margin", n)} />
        </View>
      </View>
      <View style={{ width: 388, borderLeftWidth: 1, borderColor: page().shore }}>
        <Scroll style={{ flex: 1 }}>
          <View style={{ paddingHorizontal: 14, paddingBottom: 26 }}>
            <SideHead>{say("怎么摆", "Ways to place")}</SideHead>
            <Card id="edge" title={say("拖到屏幕边", "Drag to an edge")} note={say("碰到边上松手就位。系统自己的贴靠开着时，以系统的为准", "Let go at an edge. If the system’s own tiling is on, it is used instead")} />
            <Card id="throw" title={say("按住 ⌃⌥ 甩", "Hold ⌃⌥ and flick")} note={say("朝左右、上下或四角移动指针，再松开。读屏软件开着时不启用", "Move toward a side or corner, then let go. Off while a screen reader is on")} />
            <Card id="swipe" title={say("标题栏上两指轻扫", "Swipe on the title bar")} note={say("左右是半屏，上是铺满，下是最小化。会和浏览器的标签栏冲突", "Sides for halves, up to fill, down to minimize. Clashes with browser tab bars")} />
            <SideHead>{say("连按同一个键", "Press the same shortcut again")}</SideHead>
            <View style={{ paddingHorizontal: 10, paddingVertical: 6, gap: 8, alignItems: "flex-start" }}>
              <Segments label={say("连按同一个键", "Press the same shortcut again")} value={String(setting("again") ?? "size")} options={[{ value: "size", title: say("换大小", "Change size") }, { value: "screen", title: say("去下一块屏", "Next display") }, { value: "same", title: say("不变", "Stay") }]} onChange={(next) => void saveSetting("again", next)} />
              <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{AGAIN[String(setting("again") ?? "size")]!()}</Text>
            </View>
            <SideHead>{say("摆好以后", "After placing")}</SideHead>
            <Card id="assist" title={say("帮我填另一半", "Fill the other half")} note={say("贴到半屏后，选另一半放哪个窗口", "Choose a window for the other half")} />
            <Card id="link" title={say("一起调大小", "Resize together")} note={say("拉并排窗口中间的线，两边一起变", "Drag the line between two windows and both change")} />
            <SideHead>{say("从窗口任意处拖动", "Drag from anywhere in a window")}</SideHead>
            <View style={{ paddingHorizontal: 10, paddingVertical: 6, gap: 8, alignItems: "flex-start" }}>
              <Segments label={say("按住哪些键", "Keys to hold")} value={String(setting("drag") ?? "off")} options={KEYS.map(([value, zh, en]) => ({ value: value as string, title: say(zh, en) }))} onChange={(next) => void saveSetting("drag", next)} />
              <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{say("按住它们拖动是移动，用右键拖是改大小", "Hold them and drag to move. Drag with the right button to resize")}</Text>
            </View>
            <SideHead>{say("不管的应用", "Apps to leave alone")}</SideHead>
            <View style={{ paddingHorizontal: 10, paddingVertical: 6 }}><AppsSetting id="ignore" label={say("不管的应用", "Apps to leave alone")} /></View>
            <View style={{ marginTop: 18, paddingHorizontal: 10 }}><SettingGroup title={say("常用的键", "Everyday shortcuts")}><Shortcuts only={OFTEN} /></SettingGroup></View>
          </View>
        </Scroll>
      </View>
    </View>
  );
}

function Dial(props: { label: string; most: number; value: number; move: (n: number) => void; done: (n: number) => void }) {
  return (
    <View style={{ height: 32, gap: 16, flexDirection: "row", alignItems: "center" }}>
      <Text style={{ width: 110, fontSize: 13, color: page().text }}>{props.label}</Text>
      <Slider
        accessibilityLabel={props.label}
        min={0} max={props.most} step={1} value={Math.min(props.value, props.most)}
        onChange={({ value }) => props.move(value as number)}
        onChangeEnd={({ value }) => props.done(value as number)}
        style={{ flex: 1 }}
        trackStyle={{ height: 22, justifyContent: "center" }}
        indicatorStyle={{ height: 4, borderRadius: 2, backgroundColor: page().selected }}
        rangeStyle={{ height: 4, borderRadius: 2, backgroundColor: accent() }}
        thumbStyle={{ width: 18, height: 18, borderRadius: 9, backgroundColor: "#FFFFFF", boxShadow: "0 0 0 0.5px rgba(0, 0, 0, 0.2), 0 1px 3px rgba(0, 0, 0, 0.3)" }}
      />
      <Text style={{ width: 52, fontSize: 13, textAlign: "right", fontVariant: ["tabular-nums"], color: page().sub }}>{say(`${props.value} 点`, `${props.value} pt`)}</Text>
    </View>
  );
}

function Card(props: { id: Gesture; title: string; note: string }) {
  const on = () => setting(props.id) === true;
  return (
    <View style={{ padding: 10, gap: 13, flexDirection: "row", alignItems: "center" }}>
      <Picture of={props.id} on={on()} />
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{props.title}</Text>
        <Text style={{ fontSize: 12, lineHeight: 16, color: page().sub }}>{props.note}</Text>
      </View>
      <Toggle bare label={props.title} value={on()} onChange={(next) => void saveSetting(props.id, next)} />
    </View>
  );
}

/** 每种摆法画一小块屏幕，开着的用强调色。 */
function Picture(props: { of: Gesture; on: boolean }) {
  const main = () => (props.on ? accent() : fade(page().text, 0.4));
  const pale = () => (props.on ? fade(accent(), 0.26) : fade(page().text, 0.13));
  const box = (style: ViewStyle, color: string): JSX.Element => <View style={{ position: "absolute", borderRadius: 3, backgroundColor: color, ...style }} />;
  const sign = (name: string, style: ViewStyle): JSX.Element => <View style={{ position: "absolute", ...style }}><Symbol name={name} size={12} color={main()} /></View>;
  return (
    <View style={{ width: 68, height: 46, borderRadius: 8, overflow: "hidden", backgroundColor: page().water, boxShadow: `0 0 0 1px ${fade(page().text, 0.12)}` }}>
      <If when={props.of === "edge"}>{box({ left: 0, top: 0, bottom: 0, width: 34 }, pale())}{box({ left: 0, top: 0, bottom: 0, width: 4 }, main())}{sign("cursorarrow", { left: 8, top: 17 })}</If>
      <If when={props.of === "throw"}>{box({ right: 4, top: 4, bottom: 4, width: 28 }, pale())}{box({ left: 7, top: 15, width: 20, height: 16 }, main())}{sign("arrow.right", { left: 34, top: 17 })}</If>
      <If when={props.of === "swipe"}>{box({ left: 12, right: 12, top: 7, bottom: 7 }, pale())}{box({ left: 12, right: 12, top: 7, height: 11 }, main())}{sign("arrow.left.and.right", { left: 27, top: 24 })}</If>
      <If when={props.of === "assist"}>{box({ left: 4, top: 4, bottom: 4, width: 28 }, main())}{box({ right: 4, top: 4, width: 13, height: 17 }, pale())}{box({ right: 19, top: 4, width: 13, height: 17 }, pale())}{box({ right: 4, bottom: 4, width: 13, height: 17 }, pale())}{box({ right: 19, bottom: 4, width: 13, height: 17 }, pale())}</If>
      <If when={props.of === "link"}>{box({ left: 4, top: 4, bottom: 4, width: 36 }, pale())}{box({ right: 4, top: 4, bottom: 4, width: 20 }, pale())}{box({ left: 41, top: 10, bottom: 10, width: 3 }, main())}</If>
    </View>
  );
}
