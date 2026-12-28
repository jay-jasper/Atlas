// 小折线图，只看走势。颜色跟着主题的文字色，靠透明度分深浅。
import { colors } from "atlas-sdk";
import { Canvas } from "nsh";

/** `values` 从旧到新；`most` 不写就按里面最大的。`null` 是那时没有记录，断开不连。 */
export function Spark(props: { values: (number | null)[]; most?: number; height: number; label: string; color?: string }) {
  return (
    <Canvas
      accessibilityLabel={props.label}
      style={{ height: props.height, alignSelf: "stretch" }}
      draw={(cx, { width, height }) => {
        const values = props.values;
        const top = props.most ?? Math.max(1, ...values.map((v) => v ?? 0)) * 1.1;
        const x = (i: number) => (i / Math.max(values.length - 1, 1)) * width;
        const y = (v: number) => height - 1 - (Math.min(v, top) / top) * (height - 3);
        const color = props.color ?? colors().text;
        let run: number[] = [];
        const draw = () => {
          if (run.length > 1) {
            cx.beginPath();
            run.forEach((i, n) => (n ? cx.lineTo(x(i), y(values[i]!)) : cx.moveTo(x(i), y(values[i]!))));
            cx.strokeStyle = color;
            cx.globalAlpha = 0.85;
            cx.lineWidth = 1.5;
            cx.lineJoin = "round";
            cx.stroke();
            cx.lineTo(x(run.at(-1)!), height);
            cx.lineTo(x(run[0]!), height);
            cx.closePath();
            cx.fillStyle = color;
            cx.globalAlpha = 0.12;
            cx.fill();
          }
          run = [];
        };
        values.forEach((v, i) => (v === null ? draw() : run.push(i)));
        draw();
      }}
    />
  );
}
