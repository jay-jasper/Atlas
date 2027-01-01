// 面板里的“从图片取色”。
import { Button, colors, copyText, openCommand, say, selection, setChrome } from "atlas-sdk";
import { effect, Image, Scroll, signal, Text, View } from "nsh";
import { here } from "../shared/paths";
import { addPalette, type Found, hex, isImage, lines, readImage, variables, written } from "./store";

export function ImageColors() {
  const found = signal<Found | null>(null);
  const problem = signal("");
  let name = "";
  const read = async (from: string) => {
    problem.set("");
    try {
      const next = await readImage(from);
      if (!next) return;
      name = isImage(from) ? here.nameOf(from).replace(/\.\w+$/, "") : "";
      found.set(next);
    } catch (error) {
      problem.set((error as Error).message);
    }
  };
  void selection.read().catch(() => ({ files: [] as string[] })).then(({ files }) => {
    const image = files?.find(isImage);
    if (image) void read(image);
  });
  const all = () => found()!.colors.map((c) => c.color);
  effect(() =>
    setChrome({
      search: false, title: say("图片取色", "Image colors"), status: found() ? `${found()!.width} × ${found()!.height}` : "",
      actions: [
        ...(found() ? [
          { title: say("复制全部颜色", "Copy all colors"), run: () => copyText(lines(all())) },
          { title: say("复制为 CSS 变量", "Copy as CSS variables"), run: () => copyText(variables(all())) },
          { title: say("存为色板", "Save as palette"), shortcut: "mod+s", run: async () => { await addPalette(name || say("图片颜色", "Image colors"), all()); openCommand("desk"); } },
        ] : []),
        { title: say("使用剪贴板中的图片", "Use the clipboard image"), shortcut: "mod+shift+v", run: () => read("clipboard") },
        { title: say("框选屏幕区域", "Select an area of the screen"), shortcut: "mod+shift+4", run: () => read("screen") },
      ],
    }),
  );
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ padding: 20, gap: 16 }}>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Button title={say("使用剪贴板中的图片", "Use the clipboard image")} onPress={() => void read("clipboard")} />
          <Button title={say("框选屏幕区域", "Select an area of the screen")} onPress={() => void read("screen")} />
        </View>
        <If when={problem()}><Text style={{ fontSize: 13, color: colors().text }}>{problem()}</Text></If>
        <If when={found()} else={<Text style={{ fontSize: 13, color: colors().sub }}>{say("先在访达中选中图片再打开，可直接使用该图片", "Select an image in Finder before opening this to use it directly")}</Text>}>
          {(now) => (
            <View style={{ gap: 16 }}>
              <Image src={now().image} style={{ alignSelf: "center", width: 200, height: 200, objectFit: "contain" }} />
              <View style={{ gap: 6 }}>
                <Each of={now().colors}>
                  {(one) => (
                    <View role="button" accessibilityLabel={say(`复制 ${written(one().color)}`, `Copy ${written(one().color)}`)} onPress={() => void copyText(written(one().color))} style={{ flexDirection: "row", alignItems: "center", gap: 12, height: 32 }}>
                      <View style={{ width: `${Math.max(6, one().part * 60)}%`, height: 28, borderRadius: 6, borderWidth: 1, borderColor: colors().selected, backgroundColor: hex(one().color) }} />
                      <Text style={{ fontSize: 13, color: colors().text }}>{written(one().color)}</Text>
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
