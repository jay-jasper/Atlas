// 要用户拿主意的小窗：授权、工具提问、安装。不要系统的标题栏，拖空白处能移动。
import { type JSX, Text, View } from "nsh";
import { isPlain, pageColors } from "../state";
import type { Colors } from "../theme";
import { accent, onAccent, Symbol } from "./parts";
import { Texture } from "./Texture";

/** 开窗时用的：没有标题栏，也没有红黄绿。 */
export const BARE = { titleBar: { style: "hidden", controls: "app" } } as const;

export function Dialog(props: { width?: number; children?: JSX.Element }) {
  return (
    <View desktop={{ windowDrag: true }} style={{ width: props.width, overflow: "hidden", backgroundColor: pageColors().panel }}>
      <If when={!isPlain()}><Texture /></If>
      {props.children}
    </View>
  );
}

/** 小窗里的大按钮，一排平分。`strong` 只给没有风险的那一个。 */
export function Act(props: { colors: Colors; title: string; strong?: boolean; onPress: () => void }) {
  return (
    <View
      role="button"
      accessibilityLabel={props.title}
      onPress={props.onPress}
      hoverStyle={{ opacity: 0.86 }}
      activeStyle={{ opacity: 0.65 }}
      style={{ flex: 1, height: 36, paddingHorizontal: 14, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: props.strong ? accent() : props.colors.selected }}
    >
      <Text style={{ fontSize: 13, fontWeight: 600, numberOfLines: 1, color: props.strong ? onAccent() : props.colors.text }}>{props.title}</Text>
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
