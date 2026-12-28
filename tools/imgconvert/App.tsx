import { Choices, Field, say, TextField, Toggle, tool } from "atlas-sdk";
import { View } from "nsh";
import { Files } from "../shared/files";
import { saved } from "../shared/saved";

const options = saved("options", { to: "jpg", quality: "0.85", resize: "none", amount: "1920", strip: true });
const NAMES: Record<string, string> = { jpg: "JPG", png: "PNG", heic: "HEIC", avif: "AVIF", tiff: "TIFF", pdf: "PDF" };

function Convert(props: { given?: string[] }) {
  const change = (next: Partial<ReturnType<typeof options>>) => void options.set({ ...options(), ...next });
  const amount = () => Number(options().amount);
  return (
    <Files
      program="imgconvert"
      given={props.given}
      title={say("图片转换", "Image converter")}
      types={["heic", "heif", "jpg", "jpeg", "png", "webp", "avif", "tif", "tiff", "bmp", "gif", "dng", "cr2", "cr3", "nef", "arw", "raf"]}
      hint={say("把图片拖进来，或者先在访达里选好再打开", "Drop images here, or select them in Finder first")}
      ordered={options().to === "pdf"}
      go={(n) => (options().to === "pdf" ? say("合成一个 PDF", "Make one PDF") : n > 1 ? say(`转换 ${n} 张`, `Convert ${n} images`) : say("转换", "Convert"))}
      problem={() => (options().resize === "none" || amount() >= 1 ? "" : say("尺寸要写大于 0 的数字", "The size must be a number above 0"))}
      options={() => ({ ...options(), quality: Number(options().quality), amount: amount() })}
    >
      <Field label={say("换成", "Convert to")}>
        <Choices label={say("换成", "Convert to")} value={options().to} options={Object.entries(NAMES).map(([value, title]) => ({ value, title }))} onChange={(to) => change({ to })} />
      </Field>
      <If when={options().to !== "png" && options().to !== "tiff"}>
        <Field label={say("画质", "Quality")}>
          <Choices label={say("画质", "Quality")} value={options().quality} options={[{ value: "0.95", title: say("最好", "Best") }, { value: "0.85", title: say("推荐", "Recommended") }, { value: "0.6", title: say("更小", "Smaller") }]} onChange={(quality) => change({ quality })} />
        </Field>
      </If>
      <View style={{ flexDirection: "row", gap: 16 }}>
        <Field label={say("尺寸", "Size")}>
          <Choices
            label={say("尺寸", "Size")}
            value={options().resize}
            options={[{ value: "none", title: say("不变", "Keep") }, { value: "longest", title: say("长边不超过（像素）", "Longest side (px)") }, { value: "percent", title: say("缩到百分之几", "Percent") }]}
            onChange={(resize) => change({ resize, amount: resize === "percent" ? "50" : "1920" })}
          />
        </Field>
        <If when={options().resize !== "none"}>
          <View style={{ width: 110 }}><TextField testID="amount" label={say("多少", "How much")} value={options().amount} onChange={(v) => change({ amount: v })} /></View>
        </If>
      </View>
      <Toggle label={say("去掉位置和拍摄信息", "Remove location and camera details")} value={options().strip} onChange={(strip) => change({ strip })} />
    </Files>
  );
}
tool({ convert: { view: ({ files }) => <Convert given={files} /> } });
