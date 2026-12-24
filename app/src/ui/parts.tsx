// 几个页面都用的小零件。颜色由用的地方给：面板跟主题，普通窗口跟系统。
import { type JSX, Text, View } from "nsh";
import { Switch } from "nsh/base";
import type { Colors } from "../theme";

export function Line(props: { colors: Colors; title: string; note?: string | null; children?: JSX.Element }) {
  return (
    <View style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 16 }}>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={{ fontSize: 15, color: props.colors.text }}>{props.title}</Text>
        <If when={props.note}>{(note) => <Text style={{ fontSize: 13, color: props.colors.sub }}>{note()}</Text>}</If>
      </View>
      {props.children}
    </View>
  );
}

export function Button(props: { colors: Colors; title: string; onPress: () => void }) {
  return (
    <View
      role="button"
      onPress={props.onPress}
      style={{ height: 30, paddingHorizontal: 14, borderRadius: 8, justifyContent: "center", backgroundColor: props.colors.selected }}
    >
      <Text style={{ fontSize: 13, color: props.colors.text }}>{props.title}</Text>
    </View>
  );
}

export function Toggle(props: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <Switch
      accessibilityLabel={props.label}
      checked={props.on}
      onChange={({ checked }) => props.onChange(checked)}
      trackClass="w-10 h-6 p-0.5 rounded-full bg-zinc-500 checked:bg-blue-600"
      thumbClass="size-5 rounded-full bg-white checked:translate-x-4"
    />
  );
}

export function Heading(props: { colors: Colors; children: string }) {
  return <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: props.colors.sub }}>{props.children}</Text>;
}
