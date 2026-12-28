import { Button, Choices, Field, files, say, TextField, tool } from "atlas-sdk";
import { View } from "nsh";
import { Files, nameOf } from "../shared/files";
import { saved } from "../shared/saved";

const options = saved("options", { kind: "text", text: "", logo: "", color: "#FFFFFF", size: "0.2", alpha: "0.6", place: "bottom-right" });
type Options = ReturnType<typeof options>;
function Mark(props: { given?: string[] }) {
  const change = (next: Partial<Options>) => void options.set({ ...options(), ...next });
  const pick = (label: string, key: keyof Options, all: [string, string][]) => (
    <Field label={label}><Choices label={label} value={options()[key]} options={all.map(([value, title]) => ({ value, title }))} onChange={(v) => change({ [key]: v })} /></Field>
  );
  const logo = async () => {
    const [path] = await files.pick({ types: ["png", "jpg", "jpeg", "heic", "webp", "tiff"] });
    if (path) change({ logo: path });
  };
  return (
    <Files
      program="watermark"
      given={props.given}
      title={say("水印", "Watermark")}
      types={["png", "jpg", "jpeg", "heic", "avif", "webp", "tif", "tiff"]}
      hint={say("把图片拖进来，或者先在访达里选好再打开", "Drop images here, or select them in Finder first")}
      go={(n) => (n > 1 ? say(`加到 ${n} 张图上`, `Add to ${n} images`) : say("加水印", "Add watermark"))}
      problem={() => (options().kind === "text" ? (options().text.trim() ? "" : say("先写水印的字", "Enter the watermark text first")) : options().logo ? "" : say("先选一张水印图片", "Choose a watermark image first"))}
      options={() => ({ ...options(), size: Number(options().size), alpha: Number(options().alpha) })}
    >
      {pick(say("用什么", "Use"), "kind", [["text", say("文字", "Text")], ["image", say("图片", "Image")]])}
      <If when={options().kind === "text"} else={<Button title={options().logo ? nameOf(options().logo) : say("选水印图片", "Choose a watermark image")} onPress={() => void logo()} />}>
        <TextField testID="text" label={say("水印的字", "Watermark text")} value={options().text} onChange={(text) => change({ text })} />
      </If>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 16 }}>
        {pick(say("放在哪", "Position"), "place", [["bottom-right", say("右下", "Bottom right")], ["bottom-left", say("左下", "Bottom left")], ["bottom", say("下边中间", "Bottom center")], ["top-right", say("右上", "Top right")], ["top-left", say("左上", "Top left")], ["center", say("正中", "Center")], ["tile", say("铺满", "Tiled")]])}
        {pick(say("占图宽多少", "Width"), "size", [["0.1", "10%"], ["0.2", "20%"], ["0.35", "35%"], ["0.6", "60%"]])}
        {pick(say("多明显", "Opacity"), "alpha", [["0.25", say("淡", "Faint")], ["0.6", say("中", "Medium")], ["1", say("清楚", "Solid")]])}
        <If when={options().kind === "text"}>{pick(say("颜色", "Color"), "color", [["#FFFFFF", say("白", "White")], ["#000000", say("黑", "Black")], ["#E5484D", say("红", "Red")]])}</If>
      </View>
    </Files>
  );
}
tool({ mark: { view: (input) => <Mark given={input.files} /> } });
