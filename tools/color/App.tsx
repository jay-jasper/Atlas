import { Answers, colors, copyText, Grid, openCommand, openWindow, type Result, results, say, searchText, tool } from "atlas-sdk";
import { platform, Text, View } from "nsh";
import { formats, isWide, parseColor, toHex } from "../shared/color";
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
      placeholder={say("找取过的颜色", "Find a color you picked")}
      empty={platform.os === "macos" ? say("还没有取过颜色", "No colors picked yet") : say("还没有颜色，在大窗口里打一个加进来", "No colors yet. Add one in the window")}
      render={(c) => (
        <View style={{ alignItems: "center", gap: 6 }}>
          <View style={{ width: 64, height: 44, borderRadius: 8, borderWidth: 1, borderColor: colors().selected, backgroundColor: hex(c) }} />
          <Text style={{ numberOfLines: 1, fontSize: 11, color: colors().text }}>{written(c)}</Text>
        </View>
      )}
      actions={(c) => [
        { title: say("复制", "Copy"), run: () => copyText(written(c)) },
        { title: say("看全部写法和对比度", "See every format and contrast"), shortcut: "mod+o", run: () => openCommand("desk", { text: c }) },
        ...["HEX", "RGB", "HSL", "OKLCH", "SwiftUI"].map((name) => ({ title: say(`复制成 ${name}`, `Copy as ${name}`), run: () => copyText(written(c, name)) })),
        { title: say("删掉", "Remove"), shortcut: "mod+backspace", run: () => forget(c) },
      ]}
      always={[platform.os === "macos" ? { title: say("取一个新的", "Pick a new one"), shortcut: "mod+n", run: pick } : { title: say("打开大窗口", "Open the window"), shortcut: "mod+n", run: () => openCommand("desk") }]}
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
    note: isWide(color) && ["HEX", "RGB", "HSL", "HWB", "UIKit"].includes(name) ? `${name}，${say("取了最接近的", "nearest")}` : name,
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
        placeholder={say("打一个颜色", "Type a color")}
        hint={say("能认 #ff8800、rgb()、hsl()、oklch()、lab()、color(display-p3 …) 和颜色名", "Knows #ff8800, rgb(), hsl(), oklch(), lab(), color(display-p3 …) and color names")}
        empty={say("认不出这个颜色", "Not a color")}
      />
    ),
  },
  contrast: { view: (input) => <Contrast text={input.text} /> },
  palette: { view: () => <ImageColors /> },
  desk: { window: { title: () => say("颜色", "Color"), width: 1000, height: 780, minWidth: 780, minHeight: 480, view: (input) => <Swatches start={input.text} /> } },
  settings: { window: { title: () => say("颜色的设置", "Color settings"), width: 620, height: 680, minWidth: 500, minHeight: 440, view: () => <Prefs /> } },
}, undefined, undefined, () => openWindow("settings"));
