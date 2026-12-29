// 菜单栏小窗里的一行：左边图，中间字，右边小字。点了先收起小窗再做，粘贴这类才会落到用户的应用里。
import { menuBar, page, perform } from "atlas-sdk";
import { type JSX, Text, View } from "nsh";

export function BarLine(props: { title: string; icon?: JSX.Element; note?: string; onPress: () => unknown }) {
  return (
    <View
      role="button"
      accessibilityLabel={props.title}
      onPress={() => { menuBar.close(); void perform(props.onPress); }}
      hoverStyle={{ backgroundColor: page().selected }}
      style={{ minHeight: 34, paddingHorizontal: 10, gap: 10, borderRadius: 8, flexDirection: "row", alignItems: "center" }}
    >
      <View style={{ width: 28, alignItems: "center" }}>{props.icon}</View>
      <Text style={{ flex: 1, numberOfLines: 1, fontSize: 13, color: page().text }}>{props.title}</Text>
      <Text style={{ maxWidth: 110, numberOfLines: 1, fontSize: 11, color: page().sub }}>{props.note ?? ""}</Text>
    </View>
  );
}
