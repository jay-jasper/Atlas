// 窗口管理的“手感”：左边一块真比例的屏幕，拉间距马上看到；右边是每种摆法的小图，点一下开关。
import { accent, AppsSetting, fade, type FrontWindow, page, say, saveSetting, Segments, setting, SettingGroup, Shortcuts, SideHead } from "atlas-sdk";
import { type JSX, platform, Scroll, signal, Text, View } from "nsh";
import { Slider } from "nsh/base";
import { Card } from "./Card";

const EDGE = 30;
/** 不是位置的那些，第一页上没有它们的键。 */
const OTHERS = ["keys", "grid", "next-screen", "previous-screen", "tile", "columns", "flip", "full-screen", "stash", "unstash", "minimize-all", "layout-save", ...(platform.os === "windows" ? ["on-top", "on-top-clear"] : [])];
const KEYS = [["off", "关闭", "Off"], ["cmd+ctrl", "⌃⌘", "⌃⌘"], ["cmd+alt", "⌥⌘", "⌥⌘"], ["ctrl+shift", "⌃⇧", "⌃⇧"]] as const;
const AGAIN: Record<string, () => string> = {
  size: () => say("半屏依次切换为二分之一、三分之二、三分之一", "Halves go to one half, two thirds, then one third"),
  screen: () => say("保持位置不变，移到下一个屏幕。只有一个屏幕时不移动", "Moves to the same position on the next display. Does nothing with one display"),
  same: () => say("始终保持同一位置", "Always the same position"),
};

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
          <View accessible accessibilityLabel={say(`两个窗口并排，间距 ${gap()} 点，距屏幕边缘 ${margin()} 点`, `Two windows side by side, ${gap()} points apart and ${margin()} from the edges`)} style={{ width: wide(), height: tall(), borderRadius: 12, overflow: "hidden", backgroundColor: page().shore, boxShadow: `0 0 0 6px ${fade(page().text, 0.8)}, 0 18px 40px rgba(0, 0, 0, 0.2)` }}>
            <View style={{ position: "absolute", left: 0, right: 0, top: 0, height: bar(), backgroundColor: fade(page().text, 0.1) }} />
            {mock(margin() * scale(), true)}
            {mock(wide() - margin() * scale() - half(), false)}
          </View>
        </View>
        <View style={{ paddingHorizontal: 30, paddingBottom: 24, gap: 6 }}>
          <Dial label={say("窗口之间", "Between windows")} most={40} value={gap()} move={gap.set} done={(n) => void saveSetting("gap", n)} />
          <Dial label={say("距屏幕边缘", "From the edges")} most={80} value={margin()} move={margin.set} done={(n) => void saveSetting("margin", n)} />
        </View>
      </View>
      <View style={{ width: 388, borderLeftWidth: 1, borderColor: page().shore }}>
        <Scroll style={{ flex: 1 }}>
          <View style={{ paddingHorizontal: 14, paddingBottom: 26 }}>
            <SideHead>{say("放置方式", "Ways to place")}</SideHead>
            <Card id="throw" title={say("按住 ⌃⌥ 轻甩", "Hold ⌃⌥ and flick")} note={say("向左右、上下或四角移动指针后松开。开启屏幕朗读软件时不启用", "Move toward a side or corner, then release. Off while a screen reader is on")} />
            <Card id="swipe" title={say("标题栏双指轻扫", "Swipe with two fingers on the title bar")} note={say("左右为半屏，上为铺满，下为最小化。可能与浏览器标签栏冲突", "Left or right for halves, up to fill, down to minimize. May conflict with browser tab bars")} />
            <SideHead>{say("忘记快捷键时", "When you forget a shortcut")}</SideHead>
            <Card id="hold" title={say("按住 ⌃⌥ 查看键位图", "Hold ⌃⌥ to see your keys")} note={say("按住片刻，屏幕上会显示各快捷键对应的位置，松开后隐藏。开启屏幕朗读软件时不启用", "Hold for a moment to show a map of your shortcuts. Release to hide it. Off while a screen reader is on")} />
            <SideHead>{say("重复按同一快捷键时", "When you repeat a shortcut")}</SideHead>
            <View style={{ paddingHorizontal: 10, paddingVertical: 6, gap: 8, alignItems: "flex-start" }}>
              <Segments label={say("重复按同一快捷键时", "When you repeat a shortcut")} value={String(setting("again") ?? "size")} options={[{ value: "size", title: say("更改大小", "Change size") }, { value: "screen", title: say("移到下一屏", "Next display") }, { value: "same", title: say("不变", "Keep in place") }]} onChange={(next) => void saveSetting("again", next)} />
              <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{AGAIN[String(setting("again") ?? "size")]!()}</Text>
            </View>
            <SideHead>{say("放置后", "After placing")}</SideHead>
            <Card id="link" title={say("同时调整大小", "Resize together")} note={say("拖动并排窗口中间的分隔线，两侧同时调整", "Drag the divider between two windows to resize both")} />
            <SideHead>{say("从窗口任意位置拖动", "Drag from anywhere in a window")}</SideHead>
            <View style={{ paddingHorizontal: 10, paddingVertical: 6, gap: 8, alignItems: "flex-start" }}>
              <Segments label={say("按住的按键", "Keys to hold")} value={String(setting("drag") ?? "off")} options={KEYS.map(([value, zh, en]) => ({ value: value as string, title: say(zh, en) }))} onChange={(next) => void saveSetting("drag", next)} />
              <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{say("按住这些键拖动可移动窗口，按住右键拖动可调整大小", "Hold them and drag to move. Drag with the right button to resize")}</Text>
            </View>
            <SideHead>{say("忽略的应用", "Ignored apps")}</SideHead>
            <View style={{ paddingHorizontal: 10, paddingVertical: 6 }}><AppsSetting id="ignore" label={say("忽略的应用", "Ignored apps")} /></View>
            <View style={{ marginTop: 18, paddingHorizontal: 10 }}><SettingGroup title={say("其他操作的快捷键", "Other shortcuts")}><Shortcuts only={OTHERS} /></SettingGroup></View>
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
