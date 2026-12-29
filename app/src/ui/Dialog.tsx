// 要用户拿主意的小窗：授权、工具提问、安装。不要系统的标题栏，拖空白处能移动。
import { type JSX, Text, View } from "nsh";
import { isPlain, pageColors } from "../state";
import { shadesOf } from "../categories";
import { alpha, type Colors } from "../theme";
import { accent, onAccent, Symbol } from "./parts";
import { Texture } from "./Texture";

/** 开窗时用的：没有标题栏，也没有红黄绿。 */
export const BARE = { titleBar: { style: "hidden", controls: "app" } } as const;

/** `tint` 是在说的那个工具，最上面淡淡一片它的颜色。 */
export function Dialog(props: { width?: number; tint?: Parameters<typeof shadesOf>[0]; children?: JSX.Element }) {
  return (
    <View desktop={{ windowDrag: true }} style={{ width: props.width, overflow: "hidden", backgroundColor: pageColors().panel }}>
      <If when={!isPlain()}><Texture /></If>
      <If when={props.tint}>{(tint) => <View style={{ position: "absolute", left: 0, top: 0, right: 0, height: 120, backgroundImage: `linear-gradient(${alpha(shadesOf(tint())[0], 0.2)}, ${alpha(shadesOf(tint())[0], 0)})` }} />}</If>
      {props.children}
    </View>
  );
}

/** 小窗最下面那排按钮：靠右，字多宽就多宽，放不下换行。左边可以写一句话。 */
export function Acts(props: { colors?: Colors; note?: string; children?: JSX.Element }) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "flex-end", gap: 8 }}>
      <If when={props.note}>{(note) => <Text style={{ flex: 1, fontSize: 12, lineHeight: 17, color: (props.colors ?? pageColors()).sub }}>{note()}</Text>}</If>
      {props.children}
    </View>
  );
}

/** 小窗里的按钮。`strong` 只给没有风险的那一个，`small` 是行里的。 */
export function Act(props: { colors: Colors; title: string; /** 几个字一样时念全。 */ label?: string; strong?: boolean; small?: boolean; onPress: () => void }) {
  const size = () => (props.small ? 26 : 32);
  return (
    <View
      role="button"
      accessibilityLabel={props.label ?? props.title}
      onPress={props.onPress}
      hoverStyle={{ opacity: 0.86 }}
      activeStyle={{ opacity: 0.65 }}
      style={{ height: size(), minWidth: props.small ? 52 : 80, paddingHorizontal: props.small ? 12 : 18, borderRadius: size() / 2, alignItems: "center", justifyContent: "center", backgroundColor: props.strong ? accent() : props.colors.selected }}
    >
      <Text style={{ fontSize: props.small ? 12 : 13, fontWeight: 600, numberOfLines: 1, color: props.strong ? onAccent() : props.colors.text }}>{props.title}</Text>
    </View>
  );
}

/** 右上角的叉。 */
export function Close(props: { label: string; onPress: () => void }) {
  return (
    <View role="button" accessibilityLabel={props.label} onPress={props.onPress} hoverStyle={{ backgroundColor: pageColors().selected }} style={{ width: 26, height: 26, borderRadius: 13, alignItems: "center", justifyContent: "center" }}>
      <Symbol name="xmark" size={11} color={pageColors().sub} or="×" />
    </View>
  );
}
