// 一条时间轴：拖两头剪掉开头结尾，或者拖一个点看某一刻。
import { colors, look } from "atlas-sdk";
import { Text, View } from "nsh";
import { Slider } from "nsh/base";

export const clock = (seconds: number, fine = false) => {
  const s = Math.max(0, seconds);
  const rest = fine ? (s % 60).toFixed(1).padStart(4, "0") : String(Math.floor(s % 60)).padStart(2, "0");
  return `${Math.floor(s / 60)}:${rest}`;
};
const accent = () => (look().dark ? "#4C9DFF" : "#0A6CDB");
export function Timeline<T extends number | [number, number]>(props: { label: string; startLabel?: string; length: number; value: T; onChange: (value: T) => void }) {
  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <Text style={{ fontSize: 12, color: colors().sub }}>{props.label}</Text>
        <Text style={{ fontSize: 12, color: colors().sub }}>{Array.isArray(props.value) ? `${clock(props.value[0], true)} – ${clock(props.value[1], true)}` : `${clock(props.value as number, true)} / ${clock(props.length, true)}`}</Text>
      </View>
      <Slider
        accessibilityLabel={props.label}
        startAccessibilityLabel={props.startLabel}
        min={0}
        max={props.length}
        step={0.1}
        value={props.value}
        onChange={({ value }) => props.onChange(value as T)}
        trackStyle={{ height: 22, justifyContent: "center" }}
        indicatorStyle={{ height: 4, borderRadius: 2, backgroundColor: colors().selected }}
        rangeStyle={{ borderRadius: 2, backgroundColor: accent() }}
        thumbStyle={{ width: 14, height: 14, borderRadius: 7, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: colors().sub }}
      />
    </View>
  );
}
