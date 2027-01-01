// 背景的选项，截图美化和录制编辑器用同一套。
import { accent, Choices, fade, Field, page, say, Symbol, Toggle } from "atlas-sdk";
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
const BACKS: [string, string, string][] = [["auto", "从图片取色", "From the image"], ["#FFFFFF", "白", "White"], ["#1E1F22", "深灰", "Dark gray"], ["#8EC5FC,#5B7FDB", "天空", "Sky"], ["#F6D365,#F08A5D", "落日", "Sunset"], ["#A8E6CF,#3A9188", "湖水", "Lake"], ["#D9C2F0,#7A5BB5", "薰衣草", "Lavender"]];
const SYMBOLS: Record<string, string> = { auto: "eyedropper", none: "slash.circle" };
/** 背景：一排色样，图片还能不要背景。 */
export function Backs(props: { value: string; onChange: (back: string) => void; image?: boolean }) {
  return (
    <View role="radiogroup" accessibilityLabel={say("背景", "Backdrop")} style={{ maxWidth: 260, gap: 9, flexDirection: "row", flexWrap: "wrap" }}>
      <Each of={props.image ? [...BACKS, ["none", "透明", "Transparent"] as (typeof BACKS)[number]] : BACKS} key={(b) => b[0]}>
        {(b) => {
          const on = () => props.value === b()[0];
          const [first, last] = b()[0].split(",");
          return (
            <View
              role="radio" accessibilityLabel={say(b()[1], b()[2])} accessibilityState={{ checked: on() }} onPress={() => props.onChange(b()[0])}
              style={{
                width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: SYMBOLS[first!] ? page().selected : first, backgroundImage: last ? `linear-gradient(135deg, ${first}, ${last})` : undefined,
                boxShadow: on() ? `0 0 0 2px ${page().panel}, 0 0 0 4px ${accent()}` : `0 0 0 1px ${fade(page().text, 0.18)}`,
              }}
            >
              <If when={SYMBOLS[first!]}>{(name) => <Symbol name={name()} size={12} color={page().text} />}</If>
            </View>
          );
        }}
      </Each>
    </View>
  );
}
export function StyleOptions(props: { value: Style; onChange: (next: Partial<Style>) => void; image?: boolean }) {
  const pick = (label: string, key: "pad" | "radius" | "shadow" | "ratio", options: [number, string][]) => (
    <Field label={label}>
      <Choices label={label} value={String(props.value[key])} options={options.map(([v, title]) => ({ value: String(v), title }))} onChange={(v) => props.onChange({ [key]: Number(v) })} />
    </Field>
  );
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 16 }}>
      <View style={{ width: "100%" }}><Field label={say("背景", "Background")}>
        <Backs value={props.value.back} image={props.image} onChange={(back) => props.onChange({ back })} />
      </Field></View>
      {pick(say("留白", "Padding"), "pad", [[0, say("无", "None")], [0.04, say("窄", "Narrow")], [0.08, say("中", "Medium")], [0.15, say("宽", "Wide")]])}
      {pick(say("圆角", "Corners"), "radius", [[0, say("直角", "Square")], [0.015, say("小", "Small")], [0.035, say("大", "Large")]])}
      {pick(say("阴影", "Shadow"), "shadow", [[0, say("无", "None")], [0.5, say("柔和", "Soft")], [1, say("明显", "Strong")]])}
      {pick(say("比例", "Ratio"), "ratio", [[0, say("跟随图片", "Same as image")], [16 / 9, "16:9"], [4 / 3, "4:3"], [1, "1:1"], [3 / 4, "3:4"], [9 / 16, "9:16"]])}
      <If when={props.image}><Toggle label={say("内容自动居中", "Center the content")} value={props.value.balance} onChange={(balance) => props.onChange({ balance })} /></If>
    </View>
  );
}
