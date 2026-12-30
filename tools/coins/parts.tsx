// 几处共用的：字母小圆、涨跌、走势图。
import { fade, look, page, say } from "atlas-sdk";
import { Canvas, Text, View } from "nsh";
import { show } from "./exchange";
import { changeText } from "./prices";
import type { Point } from "./source";
import { tint } from "./store";

const RED = () => (look().dark ? "#ff8480" : "#b92b2b");
const GREEN = () => (look().dark ? "#56cf96" : "#12703f");
/** 涨、跌、没动各是什么颜色。不用颜色时都是文字色，正负号还在。 */
export function hue(change: number | undefined, by = tint()): string {
  if (!change || by === "none") return page().text;
  return change > 0 === (by === "red") ? RED() : GREEN();
}
/** 不用别人的商标，一律画字母。 */
export function Disc(props: { symbol: string; size: number }) {
  return (
    <View accessibilityElementsHidden style={{ width: props.size, height: props.size, borderRadius: props.size / 2, alignItems: "center", justifyContent: "center", backgroundColor: fade(page().text, 0.09) }}>
      <Text style={{ fontSize: props.size * 0.42, lineHeight: props.size * 0.56, fontWeight: 700, color: page().text }}>{props.symbol.slice(0, 1).toUpperCase()}</Text>
    </View>
  );
}
export function Change(props: { value: number | undefined; size?: number; by?: ReturnType<typeof tint> }) {
  return <Text style={{ fontSize: props.size ?? 13, fontWeight: 600, textAlign: "right", numberOfLines: 1, fontVariant: ["tabular-nums"], color: hue(props.value, props.by) }}>{changeText(props.value)}</Text>;
}

/** 最高最低各在哪；没动过的画在中间。 */
export function scale(points: Point[]): { low: number; high: number; y: (price: number) => number } {
  const prices = points.map(([, price]) => price);
  const [low, high] = [Math.min(...prices), Math.max(...prices)];
  return { low, high, y: (price) => (high > low ? (high - price) / (high - low) : 0.5) };
}
/** 小走势图，只看形状。旧的画淡。 */
export function Trace(props: { points: Point[]; color: string; height: number; faint?: boolean; label: string }) {
  return (
    <Canvas
      role="image"
      accessibilityLabel={props.label}
      style={{ height: props.height, alignSelf: "stretch" }}
      draw={(cx, { width, height }) => {
        const points = props.points;
        if (points.length < 2) return;
        const [from, to] = [points[0]![0], points.at(-1)![0]];
        const { y } = scale(points);
        cx.beginPath();
        points.forEach(([at, price], i) => cx[i ? "lineTo" : "moveTo"](2 + ((at - from) / Math.max(to - from, 1)) * (width - 4), 2 + y(price) * (height - 4)));
        cx.strokeStyle = props.color;
        cx.globalAlpha = props.faint ? 0.35 : 0.9;
        cx.lineWidth = 1.6;
        cx.lineJoin = "round";
        cx.lineCap = "round";
        cx.stroke();
      }}
    />
  );
}

/** 指着的那一刻最近的一个点。 */
export function pointAt(points: Point[], share: number): Point | undefined {
  const [first, last] = [points[0], points.at(-1)];
  if (!first || !last) return undefined;
  const at = first[0] + share * (last[0] - first[0]);
  return points.reduce((a, b) => (Math.abs(b[0] - at) < Math.abs(a[0] - at) ? b : a));
}
/** 大走势图：两条横线是最高和最低，指着哪里就告诉外面。 */
export function Chart(props: { points: Point[]; color: string; hover: number | null; onHover: (share: number | null) => void; label: string }) {
  let wide = 1;
  const EDGE = 12;
  return (
    <Canvas
      testID="chart"
      role="image"
      accessibilityLabel={props.label}
      onLayout={({ bounds }) => void (wide = bounds.size.width)}
      onMouseMove={(e) => props.onHover(Math.min(1, Math.max(0, e.position.x / wide)))}
      onMouseLeave={() => props.onHover(null)}
      style={{ flex: 1, alignSelf: "stretch" }}
      draw={(cx, { width, height }) => {
        const points = props.points;
        if (points.length < 2) return;
        const [from, to] = [points[0]![0], points.at(-1)![0]];
        const { low, high, y } = scale(points);
        const X = (at: number) => ((at - from) / Math.max(to - from, 1)) * width;
        const Y = (price: number) => EDGE + y(price) * (height - EDGE * 2);
        cx.lineWidth = 1;
        cx.strokeStyle = fade(page().text, 0.1);
        for (const price of high > low ? [high, low] : [high]) {
          cx.beginPath();
          cx.moveTo(0, Y(price));
          cx.lineTo(width, Y(price));
          cx.stroke();
        }
        cx.beginPath();
        points.forEach(([at, price], i) => cx[i ? "lineTo" : "moveTo"](X(at), Y(price)));
        cx.strokeStyle = props.color;
        cx.lineWidth = 2;
        cx.lineJoin = "round";
        cx.stroke();
        cx.lineTo(width, height);
        cx.lineTo(0, height);
        cx.closePath();
        cx.fillStyle = fade(props.color, 0.1);
        cx.fill();
        const near = props.hover === null ? undefined : pointAt(points, props.hover);
        if (!near) return;
        cx.strokeStyle = fade(page().text, 0.35);
        cx.lineWidth = 1;
        cx.beginPath();
        cx.moveTo(X(near[0]), 0);
        cx.lineTo(X(near[0]), height);
        cx.stroke();
        cx.fillStyle = page().water;
        cx.beginPath();
        cx.arc(X(near[0]), Y(near[1]), 5.5, 0, Math.PI * 2);
        cx.fill();
        cx.fillStyle = props.color;
        cx.beginPath();
        cx.arc(X(near[0]), Y(near[1]), 3.5, 0, Math.PI * 2);
        cx.fill();
      }}
    />
  );
}
/** 现价在最低和最高之间的哪里。 */
export function Span(props: { low: number; high: number; now: number }) {
  const share = () => (props.high > props.low ? Math.min(1, Math.max(0, (props.now - props.low) / (props.high - props.low))) : 0.5);
  const end = (title: string, price: number, right?: boolean) => (
    <View style={{ gap: 1, alignItems: right ? "flex-end" : "flex-start" }}>
      <Text style={{ fontSize: 11, color: page().sub }}>{title}</Text>
      <Text style={{ fontSize: 13, fontWeight: 600, fontVariant: ["tabular-nums"], color: page().text }}>{show(price)}</Text>
    </View>
  );
  return (
    <View style={{ gap: 7 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>{end(say("24 小时最低", "24 h low"), props.low)}{end(say("24 小时最高", "24 h high"), props.high, true)}</View>
      <View style={{ height: 8, justifyContent: "center" }}>
        <View style={{ height: 4, borderRadius: 2, backgroundColor: fade(page().text, 0.14) }} />
        <View style={{ position: "absolute", left: `${share() * 100}%`, marginLeft: -4, width: 8, height: 8, borderRadius: 4, backgroundColor: page().text }} />
      </View>
    </View>
  );
}
