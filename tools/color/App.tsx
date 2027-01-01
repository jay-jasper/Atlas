import { Answers, colors, copyText, Grid, openCommand, openWindow, type Result, results, say, searchText, tool } from "atlas-sdk";
import { Text, View } from "nsh";
import { formats, isWide, parseColor, toHex } from "../shared/color";
import { keepBar } from "./bar";
import { Contrast } from "./Contrast";
import { Swatches } from "./Desk";
import { ImageColors } from "./Image";
import { Prefs } from "./Prefs";
import { forget, hex, pick, picked, written } from "./store";

function Recent() {
  const shown = () => picked().filter((c) => written(c).toLowerCase().includes(searchText().trim().toLowerCase()));
  return (
    <Grid
      items={shown()}
      columns={6}
      cell={92}
      id={(c) => c}
      title={(c) => written(c)}
      selectFirst={searchText() !== ""}
      placeholder={say("搜索最近的颜色", "Search recent colors")}
      empty={say("还没有取过颜色", "No colors picked yet")}
      render={(c) => (
        <View style={{ alignItems: "center", gap: 6 }}>
          <View style={{ width: 64, height: 44, borderRadius: 8, borderWidth: 1, borderColor: colors().selected, backgroundColor: hex(c) }} />
          <Text style={{ numberOfLines: 1, fontSize: 11, color: colors().text }}>{written(c)}</Text>
        </View>
      )}
      actions={(c) => [
        { title: say("复制", "Copy"), run: () => copyText(written(c)) },
        { title: say("查看全部格式和对比度", "Show all formats and contrast"), shortcut: "mod+o", run: () => openCommand("desk", { text: c }) },
        ...["HEX", "RGB", "HSL", "OKLCH", "SwiftUI"].map((name) => ({ title: say(`复制为 ${name}`, `Copy as ${name}`), run: () => copyText(written(c, name)) })),
        { title: say("删除", "Delete"), shortcut: "mod+backspace", run: () => forget(c) },
      ]}
      always={[{ title: say("取色", "Pick color"), shortcut: "mod+n", run: pick }]}
    />
  );
}

/** 选中一个普通单词时，只有真是颜色名才算。 */
function convert(text: string): Result[] {
  const color = parseColor(text);
  if (!color) return [];
  const swatch = toHex(color);
  return formats(color).map(({ name, text: line }) => ({
    title: line, color: swatch,
    note: isWide(color) && ["HEX", "RGB", "HSL", "HWB", "UIKit"].includes(name) ? say(`${name}，最接近的值`, `${name}, nearest value`) : name,
  }));
}

results(convert);
tool({
  pick: { run: () => pick() },
  recent: { view: () => <Recent /> },
  convert: {
    view: (input) => (
      <Answers
        find={convert}
        text={input.text}
        placeholder={say("输入颜色", "Type a color")}
        hint={say("支持 #ff8800、rgb()、hsl()、oklch()、lab()、color(display-p3 …) 和颜色名称", "Supports #ff8800, rgb(), hsl(), oklch(), lab(), color(display-p3 …) and color names")}
        empty={say("无法识别这个颜色", "Color not recognized")}
      />
    ),
  },
  contrast: { view: (input) => <Contrast text={input.text} /> },
  palette: { view: () => <ImageColors /> },
  desk: { window: { title: () => say("颜色", "Color"), width: 1000, height: 780, minWidth: 780, minHeight: 480, view: (input) => <Swatches start={input.text} /> } },
  settings: { window: { title: () => say("颜色设置", "Color settings"), width: 620, height: 680, minWidth: 500, minHeight: 440, view: () => <Prefs /> } },
}, keepBar, undefined, () => openWindow("settings"));
