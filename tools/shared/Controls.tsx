// 勾选框和拉杆。NSH 的这两个控件只管行为，样子在这里画。
import { colors, look } from "atlas-sdk";
import { Text } from "nsh";
import { Checkbox, Slider } from "nsh/base";

const accent = () => (look().dark ? "#0a84ff" : "#007aff");

export function Check(props: { on: boolean; label: string; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <Checkbox
      checked={props.on}
      disabled={props.disabled}
      accessibilityLabel={props.label}
      onChange={({ checked }) => props.onChange(checked)}
      style={{ width: 16, height: 16, borderRadius: 4, alignItems: "center", justifyContent: "center", opacity: props.disabled ? 0.35 : 1, borderWidth: 1, borderColor: props.on ? accent() : colors().sub, backgroundColor: props.on ? accent() : "transparent" }}
    >
      <If when={props.on}><Text style={{ fontSize: 11, lineHeight: 13, fontWeight: 700, color: "#ffffff" }}>✓</Text></If>
    </Checkbox>
  );
}
/** 0 到 1。 */
export function Slide(props: { value: number; label: string; step?: number; onChange: (value: number) => void }) {
  return (
    <Slider
      accessibilityLabel={props.label}
      min={0}
      max={100}
      step={(props.step ?? 0.01) * 100}
      value={Math.round(props.value * 100)}
      onChange={({ value }) => props.onChange((Array.isArray(value) ? value[0] : (value as number)) / 100)}
      style={{ flex: 1 }}
      trackStyle={{ height: 20, justifyContent: "center" }}
      indicatorStyle={{ height: 4, borderRadius: 2, backgroundColor: colors().selected }}
      rangeStyle={{ backgroundColor: accent(), borderRadius: 2 }}
      thumbStyle={{ width: 16, height: 16, borderRadius: 8, backgroundColor: "#ffffff", borderWidth: 1, borderColor: "rgba(0,0,0,0.18)" }}
    />
  );
}
