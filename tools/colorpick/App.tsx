import { clipboard, colors, copyText, Grid, program, say, searchText, setting, toast, tool } from "atlas-sdk";
import { Text, View } from "nsh";
import { formats, parseColor, toHex } from "../shared/color";
import { saved } from "../shared/saved";

const KEPT = 60;
const picked = saved<string[]>("picked", []);
const written = (color: string, format = setting<string>("format") ?? "HEX") => formats(parseColor(color)!).find((f) => f.name === format)?.text ?? toHex(parseColor(color)!);

async function pick(): Promise<void> {
  const color = await program.json<string | null>("colorpick", [], { seconds: 3600 });
  if (!color || !parseColor(color)) return;
  const text = written(color);
  await clipboard.write({ text });
  toast(say(`已复制 ${text}`, `Copied ${text}`));
  await picked.ready;
  await picked.set([color, ...picked().filter((c) => c !== color)].slice(0, KEPT));
}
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
      empty={say("还没有取过颜色", "No colors picked yet")}
      render={(c) => (
        <View style={{ alignItems: "center", gap: 6 }}>
          <View style={{ width: 64, height: 44, borderRadius: 8, borderWidth: 1, borderColor: colors().selected, backgroundColor: toHex(parseColor(c)!) }} />
          <Text style={{ numberOfLines: 1, fontSize: 11, color: colors().text }}>{written(c)}</Text>
        </View>
      )}
      actions={(c) => [
        { title: say("复制", "Copy"), run: () => copyText(written(c)) },
        ...["HEX", "RGB", "HSL", "OKLCH", "SwiftUI"].map((name) => ({ title: say(`复制成 ${name}`, `Copy as ${name}`), run: () => copyText(written(c, name)) })),
        { title: say("删掉", "Remove"), run: () => picked.set(picked().filter((x) => x !== c)) },
      ]}
      always={[{ title: say("取一个新的", "Pick a new one"), shortcut: "mod+n", run: pick }]}
    />
  );
}
tool({ pick: { run: pick }, recent: { view: () => <Recent /> } });
