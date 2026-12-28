import { Button, closePanel, colors, files, program, say, selection, setChrome, toast, tool, tools } from "atlas-sdk";
import { effect, Image, Scroll, signal, Text, View } from "nsh";
import { pathOf } from "../shared/files";
import { saved } from "../shared/saved";
import { PLAIN, type Style, StyleOptions } from "../shared/style";

const TYPES = ["png", "jpg", "jpeg", "heic", "tiff", "webp"];
const style = saved<Style>("style", PLAIN);
const now = () => ({ ...PLAIN, ...style() });

function Make(props: { file?: string }) {
  const file = signal(props.file ?? "");
  const image = signal("");
  const problem = signal("");
  const ask = <T,>(what: string) => program.json<T>("beautify", [what], { input: JSON.stringify({ ...now(), file: file() }), seconds: 60 });
  if (!props.file) {
    void selection.read().catch(() => ({ files: [] as string[] })).then(async ({ files: found }) => {
      const one = found?.find((f) => TYPES.includes(f.split(".").at(-1)!.toLowerCase())) ?? (await program.json<string | null>("beautify", ["clipboard"]));
      if (one && !file()) file.set(one);
    });
  }
  let round = 0;
  effect(() => {
    now();
    if (!file()) return;
    const mine = ++round;
    ask<string>("show").then((made) => mine === round && (image.set(made), problem.set("")), (error: Error) => mine === round && problem.set(error.message));
  });
  const choose = async () => file.set((await files.pick({ types: TYPES }))[0] ?? file());
  const pin = async () => {
    const path = await ask<string>("save");
    closePanel();
    if (!(await tools.open("atlas.pin/file", { files: [path] }))) toast(say("没有装贴图工具", "The pin tool isn’t installed"), true);
  };
  const canPin = signal(false);
  void tools.can(["atlas.pin/file"]).then((have) => canPin.set(have.length > 0));
  effect(() =>
    setChrome({
      search: false, title: say("截图美化", "Beautify"),
      actions: [
        ...(file() ? [
          { title: say("复制", "Copy"), shortcut: "mod+enter", run: async () => (await ask("copy"), toast(say("已复制", "Copied"))) },
          { title: say("保存", "Save"), shortcut: "mod+s", run: async () => (await ask("save"), toast(say("已存到 图片/Atlas", "Saved to Pictures/Atlas"))) },
          ...(canPin() ? [{ title: say("贴在屏幕上", "Pin to screen"), run: pin }] : []),
        ] : []),
        { title: say("换一张图片", "Choose an image"), shortcut: "mod+o", run: choose },
      ],
    }),
  );
  return (
    <Scroll style={{ flex: 1 }} onFileDrop={({ uris }) => uris[0] && file.set(pathOf(uris[0]))}>
      <View style={{ padding: 20, gap: 16 }}>
        <If when={file()} else={<View style={{ alignItems: "center", gap: 12, paddingVertical: 60 }}><Text style={{ fontSize: 13, color: colors().sub }}>{say("把图片拖进来，或者先复制一张", "Drop an image here, or copy one first")}</Text><Button title={say("选图片", "Choose an image")} onPress={() => void choose()} /></View>}>
          <If when={!problem()} else={<Text style={{ fontSize: 13, color: colors().text }}>{problem()}</Text>}>
            <If when={image()}>{(src) => <Image src={src()} accessibilityLabel={say("预览", "Preview")} style={{ alignSelf: "center", width: 440, height: 260, objectFit: "contain" }} />}</If>
          </If>
          <StyleOptions value={now()} image onChange={(next) => void style.set({ ...now(), ...next })} />
        </If>
      </View>
    </Scroll>
  );
}
tool({ make: { view: (input) => <Make file={input.files?.[0]} /> } });
