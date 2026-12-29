// 圆头的选单，给设备、语言这类名字长、项目多的用。
import { page, Symbol } from "atlas-sdk";
import { Text, View } from "nsh";
import { Menu } from "nsh/desktop";

/** 选设备。设备名字常常很长，系统的选单会跟着变宽，冲出窗口；这里收住，点开还是全名。 */
export function Device(props: { label: string; value: string; options: { value: string; title: string }[]; onChange: (value: string) => void }) {
  const title = () => props.options.find((o) => o.value === props.value)?.title ?? "";
  return (
    <View
      role="button"
      accessibilityLabel={`${props.label}，${title()}`}
      onPress={() => void Menu.popup(props.options.map((o) => ({ label: o.title, checked: o.value === props.value, onSelect: () => props.onChange(o.value) })))}
      style={{ maxWidth: 210, height: 28, paddingLeft: 12, paddingRight: 9, gap: 6, borderRadius: 14, flexDirection: "row", alignItems: "center", backgroundColor: page().selected }}
    >
      <Text style={{ flexShrink: 1, fontSize: 12, fontWeight: 500, numberOfLines: 1, color: page().text }}>{title()}</Text>
      <Symbol name="chevron.up.chevron.down" size={9} color={page().sub} />
    </View>
  );
}
