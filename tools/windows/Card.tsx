// 一种摆法一张卡：左边画给你看，右边是开关。“拖动”和“手感”两页共用。
import { accent, fade, page, saveSetting, setting, Symbol, Toggle } from "atlas-sdk";
import { type JSX, Text, View, type ViewStyle } from "nsh";

type Gesture = "edge" | "throw" | "assist" | "link" | "swipe" | "center" | "areas" | "hold";

export function Card(props: { id: Gesture; title: string; note: string }) {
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
      <If when={props.of === "center"}>{box({ left: 16, right: 16, top: 11, bottom: 11 }, pale())}{box({ left: 33, top: 3, bottom: 3, width: 2, borderRadius: 1 }, main())}{box({ left: 5, right: 5, top: 22, height: 2, borderRadius: 1 }, main())}</If>
      <If when={props.of === "areas"}>{box({ left: 4, top: 4, bottom: 4, width: 36 }, pale())}{box({ right: 4, top: 4, height: 17, width: 21 }, main())}{box({ right: 4, bottom: 4, height: 18, width: 21 }, pale())}</If>
      <If when={props.of === "hold"}>{box({ left: 6, top: 8, width: 17, height: 13 }, main())}{box({ left: 26, top: 8, width: 17, height: 13 }, main())}<Each of={[6, 26, 46]}>{(left) => box({ left: left(), bottom: 8, width: 17, height: 13 }, pale())}</Each>{box({ left: 46, top: 8, width: 17, height: 13 }, pale())}</If>
      <If when={props.of === "link"}>{box({ left: 4, top: 4, bottom: 4, width: 36 }, pale())}{box({ right: 4, top: 4, bottom: 4, width: 20 }, pale())}{box({ left: 41, top: 10, bottom: 10, width: 3 }, main())}</If>
    </View>
  );
}
