import { Choices, Field, say, TextField, Toggle, tool } from "atlas-sdk";
import { Files } from "../shared/files";
import { saved } from "../shared/saved";

const options = saved("options", { quality: "0.72", limit: "", replace: false });

function Shrink(props: { given?: string[] }) {
  const change = (next: Partial<ReturnType<typeof options>>) => void options.set({ ...options(), ...next });
  const limit = () => (options().limit.trim() ? Number(options().limit) : 0);
  return (
    <Files
      program="imgsmall"
      given={props.given}
      title={say("图片压缩", "Image compressor")}
      types={["png", "jpg", "jpeg", "heic", "avif", "gif", "webp"]}
      hint={say("把图片拖进来，或者先在访达里选好再打开", "Drop images here, or select them in Finder first")}
      go={(n) => (n > 1 ? say(`压缩 ${n} 张`, `Compress ${n} images`) : say("压缩", "Compress"))}
      problem={() => (Number.isFinite(limit()) && limit() >= 0 ? "" : say("大小要写数字", "The size must be a number"))}
      options={() => ({ quality: Number(options().quality), limit: limit(), replace: options().replace })}
    >
      <Field label={say("画质", "Quality")}>
        <Choices
          label={say("画质", "Quality")}
          value={options().quality}
          options={[{ value: "0.85", title: say("看不出差别", "No visible difference") }, { value: "0.72", title: say("推荐", "Recommended") }, { value: "0.5", title: say("更小", "Smaller") }]}
          onChange={(quality) => change({ quality })}
        />
      </Field>
      <TextField testID="limit" label={say("每张不超过多少 KB，空着不限制", "Keep each under this many KB. Leave empty for no limit")} value={options().limit} onChange={(v) => change({ limit: v })} placeholder="500" />
      <Toggle label={say("替换原来的图片", "Replace the originals")} note={say("原来的会进废纸篓，后悔了可以放回去", "The originals go to the Trash, so you can put them back")} value={options().replace} onChange={(on) => change({ replace: on })} />
    </Files>
  );
}
tool({ shrink: { view: ({ files }) => <Shrink given={files} /> } });
