// 美化：左边是垫好背景的样子，右边挑背景、留白、圆角。选过的下次还是这样。
import { Act, Desk, DeskBar, files, Nothing, page, perform, program, say, selection, toast } from "atlas-sdk";
import { effect, Image, Scroll, signal, View } from "nsh";
import { nameOf, pathOf } from "../shared/files";
import { saved } from "../shared/saved";
import { PLAIN, type Style, StyleOptions } from "../shared/style";
import { pin } from "./flow";

const TYPES = ["png", "jpg", "jpeg", "heic", "tiff", "webp"];
const style = saved<Style>("style", PLAIN);
const now = () => ({ ...PLAIN, ...style() });

export function Dress(props: { file?: string }) {
  const file = signal(props.file ?? "");
  const image = signal("");
  const problem = signal("");
  const ask = <T,>(what: string) => program.json<T>("wall", [what], { input: JSON.stringify({ ...now(), file: file() }), seconds: 60 });
  // 没说是哪张：访达里选中的，再没有就用剪贴板里的
  if (!props.file) {
    void selection.read().catch(() => ({ files: [] as string[] })).then(async ({ files: found }) => {
      const one = found?.find((f) => TYPES.includes(f.split(".").at(-1)!.toLowerCase())) ?? (await program.json<string | null>("wall", ["clipboard"]));
      if (one && !file()) file.set(one);
    }).catch((error: unknown) => console.warn(String(error)));
  }
  let round = 0;
  effect(() => {
    now();
    if (!file()) return;
    const mine = ++round;
    ask<string>("styled").then((made) => mine === round && (image.set(made), problem.set("")), (error: Error) => mine === round && problem.set(error.message));
  });
  const choose = () => perform(async () => file.set((await files.pick({ types: TYPES }))[0] ?? file()));
  return (
    <Desk>
      <DeskBar clear title={say("美化", "Beautify")} note={file() ? nameOf(file()) : ""}>
        <If when={file()}>
          <Act title={say("换一张", "Change image")} symbol="photo" onPress={choose} />
          <Act title={say("贴在屏幕上", "Pin to screen")} symbol="pin" onPress={() => perform(async () => pin(await ask<string>("styled-save")))} />
          <Act title={say("保存", "Save")} symbol="square.and.arrow.down" onPress={() => perform(async () => (await ask("styled-save"), toast(say("已存好", "Saved"))))} />
          <Act strong title={say("复制", "Copy")} symbol="doc.on.doc" onPress={() => perform(async () => (await ask("styled-copy"), toast(say("已复制", "Copied"))))} />
        </If>
      </DeskBar>
      <View style={{ flex: 1, flexDirection: "row", borderTopWidth: 1, borderColor: page().shore }} onFileDrop={({ uris }) => uris[0] && file.set(pathOf(uris[0]))}>
        <If when={file()} else={
          <Nothing symbol="photo.artframe" title={say("把图片拖进来", "Drop an image here")} note={say("先复制一张再打开这里也行", "Or copy one before you open this")}><Act strong title={say("选图片", "Choose an image")} onPress={choose} /></Nothing>
        }>
          <View style={{ flex: 1, padding: 26 }}>
            <If when={!problem()} else={<Nothing symbol="exclamationmark.triangle" title={say("这张做不了", "Couldn’t use this image")} note={problem()} />}>
              <If when={image()}>{(src) => <Image src={src()} accessibilityLabel={say("预览", "Preview")} style={{ flex: 1, objectFit: "contain" }} />}</If>
            </If>
          </View>
          <View style={{ width: 216, borderLeftWidth: 1, borderColor: page().shore }}>
            <Scroll style={{ flex: 1 }}><View style={{ padding: 20 }}><StyleOptions value={now()} image onChange={(next) => void style.set({ ...now(), ...next })} /></View></Scroll>
          </View>
        </If>
      </View>
    </Desk>
  );
}
