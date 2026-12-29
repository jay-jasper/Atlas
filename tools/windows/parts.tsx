// 工作台底下那一条的零件，几页共用。
import { accent, fade, page, say } from "atlas-sdk";
import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";

/** 图纸右下角那种标题栏的一格。 */
export function Box(props: { caption: string; width?: number; flex?: boolean; children?: unknown }) {
  return (
    <View style={{ flex: props.flex ? 1 : undefined, minWidth: 0, width: props.width, paddingHorizontal: 16, gap: 3, justifyContent: "center", borderRightWidth: 1, borderColor: page().shore }}>
      <Text style={{ fontSize: 11, numberOfLines: 1, color: page().sub }}>{props.caption}</Text>
      {props.children as never}
    </View>
  );
}

export function NameBox(props: { hint: string; value: string; onChange: (value: string) => void; onSubmit: () => void }) {
  const focused = signal(false);
  return (
    <Input
      autoCorrect={false}
      accessibilityLabel={say("名字", "Name")}
      placeholder={props.hint}
      maxLength={100}
      value={props.value}
      onChange={({ value }) => props.onChange(value)}
      onSubmit={props.onSubmit}
      onFocus={() => focused.set(true)}
      onBlur={() => focused.set(false)}
      style={{ height: 28, marginHorizontal: -8, paddingHorizontal: 8, borderRadius: 7, fontSize: 15, fontWeight: 600, color: page().text, placeholderColor: page().sub, backgroundColor: page().selected, boxShadow: focused() ? `0 0 0 2px ${fade(accent(), 0.55)}` : "none" }}
    />
  );
}
