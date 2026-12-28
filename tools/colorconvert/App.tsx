import { Answers, type Result, results, say, tool } from "atlas-sdk";
import { formats, isWide, parseColor, toHex } from "../shared/color";

/** 选中一个普通单词时，只有真是颜色名才算。 */
function convert(text: string): Result[] {
  const color = parseColor(text);
  if (!color) return [];
  const swatch = toHex(color);
  return formats(color).map(({ name, text: written }) => ({
    title: written, color: swatch,
    note: isWide(color) && ["HEX", "RGB", "HSL", "HWB", "UIKit"].includes(name) ? `${name}，${say("取了最接近的", "nearest")}` : name,
  }));
}

results(convert);
tool({
  convert: {
    view: (input) => (
      <Answers
        find={convert}
        text={input.text}
        placeholder={say("打一个颜色", "Type a color")}
        hint={say("能认 #ff8800、rgb()、hsl()、oklch()、lab()、color(display-p3 …) 和颜色名", "Knows #ff8800, rgb(), hsl(), oklch(), lab(), color(display-p3 …) and color names")}
        empty={say("认不出这个颜色", "Not a color")}
      />
    ),
  },
});
