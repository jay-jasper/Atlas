// 背景的选项，截图美化和录制编辑器用同一套。
import { Choices, Field, say, Toggle } from "atlas-sdk";
import { View } from "nsh";

export interface Style {
  pad: number;
  radius: number;
  shadow: number;
  back: string;
  ratio: number;
  balance: boolean;
}
export const PLAIN: Style = { pad: 0.08, radius: 0.015, shadow: 0.5, back: "auto", ratio: 0, balance: true };
export function StyleOptions(props: { value: Style; onChange: (next: Partial<Style>) => void; image?: boolean }) {
  const pick = (label: string, key: "pad" | "radius" | "shadow" | "ratio", options: [number, string][]) => (
    <Field label={label}>
      <Choices label={label} value={String(props.value[key])} options={options.map(([v, title]) => ({ value: String(v), title }))} onChange={(v) => props.onChange({ [key]: Number(v) })} />
    </Field>
  );
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 16 }}>
      <Field label={say("背景", "Background")}>
        <Choices
          label={say("背景", "Background")}
          value={props.value.back}
          options={[
            { value: "auto", title: say("从图里取色", "From the image") }, { value: "#FFFFFF", title: say("白", "White") }, { value: "#1E1F22", title: say("深灰", "Dark gray") },
            { value: "#8EC5FC,#5B7FDB", title: say("天空", "Sky") }, { value: "#F6D365,#F08A5D", title: say("落日", "Sunset") }, { value: "#A8E6CF,#3A9188", title: say("湖水", "Lake") }, { value: "#D9C2F0,#7A5BB5", title: say("薰衣草", "Lavender") },
            ...(props.image ? [{ value: "none", title: say("透明", "Transparent") }] : []),
          ]}
          onChange={(back) => props.onChange({ back })}
        />
      </Field>
      {pick(say("留白", "Padding"), "pad", [[0, say("没有", "None")], [0.04, say("窄", "Narrow")], [0.08, say("中", "Medium")], [0.15, say("宽", "Wide")]])}
      {pick(say("圆角", "Corners"), "radius", [[0, say("直角", "Square")], [0.015, say("小", "Small")], [0.035, say("大", "Large")]])}
      {pick(say("阴影", "Shadow"), "shadow", [[0, say("没有", "None")], [0.5, say("柔和", "Soft")], [1, say("明显", "Strong")]])}
      {pick(say("比例", "Ratio"), "ratio", [[0, say("跟着图", "As is")], [16 / 9, "16:9"], [4 / 3, "4:3"], [1, "1:1"], [3 / 4, "3:4"], [9 / 16, "9:16"]])}
      <If when={props.image}><Toggle label={say("内容自动居中", "Center the content")} value={props.value.balance} onChange={(balance) => props.onChange({ balance })} /></If>
    </View>
  );
}
