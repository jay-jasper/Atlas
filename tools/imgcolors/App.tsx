import { Button, colors, copyText, program, say, selection, setChrome, tool } from "atlas-sdk";
import { effect, Image, Scroll, signal, Text, View } from "nsh";
import { formats, parseColor, toHex } from "../shared/color";

interface Found {
  image: string;
  width: number;
  height: number;
  colors: { color: string; part: number }[];
}
function Palette() {
  const found = signal<Found | null>(null);
  const problem = signal("");
  const read = async (from: string) => {
    problem.set("");
    try {
      const next = await program.json<Found | null>("imgcolors", ["read", from], { seconds: 600 });
      if (next) found.set(next);
    } catch (error) {
      problem.set((error as Error).message);
    }
  };
  void selection.read().catch(() => ({ files: [] as string[] })).then(({ files }) => {
    const image = files?.find((file) => /\.(png|jpe?g|heic|webp|gif|tiff?|bmp|avif)$/i.test(file));
    if (image) void read(image);
  });
  const hex = (color: string) => toHex(parseColor(color)!);
  effect(() =>
    setChrome({
      search: false, title: say("图片取色", "Image colors"), status: found() ? `${found()!.width} × ${found()!.height}` : "",
      actions: [
        ...(found() ? [
          { title: say("复制全部色号", "Copy all colors"), run: () => copyText(found()!.colors.map((c) => hex(c.color)).join("\n")) },
          { title: say("复制成 CSS 变量", "Copy as CSS variables"), run: () => copyText(found()!.colors.map((c, i) => `--color-${i + 1}: ${formats(parseColor(c.color)!).find((f) => f.name === "OKLCH")!.text};`).join("\n")) },
        ] : []),
        { title: say("用剪贴板里的图片", "Use the clipboard image"), shortcut: "mod+shift+v", run: () => read("clipboard") },
        { title: say("从屏幕上框一块", "Capture part of the screen"), shortcut: "mod+shift+4", run: () => read("screen") },
      ],
    }),
  );
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ padding: 20, gap: 16 }}>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Button title={say("用剪贴板里的图片", "Use the clipboard image")} onPress={() => void read("clipboard")} />
          <Button title={say("从屏幕上框一块", "Capture part of the screen")} onPress={() => void read("screen")} />
        </View>
        <If when={problem()}><Text style={{ fontSize: 13, color: colors().text }}>{problem()}</Text></If>
        <If when={found()} else={<Text style={{ fontSize: 13, color: colors().sub }}>{say("在访达里选中一张图片再打开，会直接用它", "Select an image in Finder before opening this to use it right away")}</Text>}>
          {(now) => (
            <View style={{ gap: 16 }}>
              <Image src={now().image} style={{ alignSelf: "center", width: 200, height: 200, objectFit: "contain" }} />
              <View style={{ gap: 6 }}>
                <Each of={now().colors}>
                  {(one) => (
                    <View role="button" accessibilityLabel={say(`复制 ${hex(one().color)}`, `Copy ${hex(one().color)}`)} onPress={() => void copyText(hex(one().color))} style={{ flexDirection: "row", alignItems: "center", gap: 12, height: 32 }}>
                      <View style={{ width: `${Math.max(6, one().part * 60)}%`, height: 28, borderRadius: 6, borderWidth: 1, borderColor: colors().selected, backgroundColor: hex(one().color) }} />
                      <Text style={{ fontSize: 13, color: colors().text }}>{hex(one().color)}</Text>
                      <Text style={{ fontSize: 13, color: colors().sub }}>{`${Math.max(1, Math.round(one().part * 100))}%`}</Text>
                    </View>
                  )}
                </Each>
              </View>
            </View>
          )}
        </If>
      </View>
    </Scroll>
  );
}
tool({ palette: { view: () => <Palette /> } });
