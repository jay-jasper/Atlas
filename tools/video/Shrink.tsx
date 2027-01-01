import { Choices, Field, say, TextField } from "atlas-sdk";
import { Files } from "../shared/files";
import { fine, last, make, options, shrinking, TYPES } from "./work";

export function Shrink(props: { given?: string[] }) {
  const change = (next: Partial<ReturnType<typeof options>>) => void options.set({ ...options(), ...next });
  return (
    <Files
      make={(...all) => { void last.set("shrink"); return make(...all); }}
      given={props.given}
      title={say("压缩视频", "Compress videos")}
      types={TYPES}
      hint={say("将视频拖到这里，或先在访达中选中再打开", "Drop videos here, or select them in Finder first")}
      go={() => (shrinking() ? say("压缩", "Compress") : say("提取声音", "Extract audio"))}
      problem={() => (fine() ? "" : say("大小必须是数字", "The size must be a number"))}
    >
      <Field label={say("输出", "Output")}>
        <Choices label={say("输出", "Output")} value={options().job} options={[{ value: "shrink", title: say("更小的 MP4", "A smaller MP4") }, { value: "sound", title: say("仅声音", "Audio only") }]} onChange={(job) => change({ job })} />
      </Field>
      <If when={shrinking()}>
        <TextField testID="limit" label={say("大小上限（MB），留空则按画质压缩", "Size limit in MB. Leave empty to use the quality setting.")} value={options().limit} onChange={(v) => change({ limit: v })} placeholder={say("不限", "No limit")} />
      </If>
      <If when={shrinking()}>
        <Field label={say("画质", "Quality")}>
          <Choices label={say("画质", "Quality")} value={options().level} options={[{ value: "0.09", title: say("更清晰", "Sharper") }, { value: "0.055", title: say("推荐", "Recommended") }, { value: "0.03", title: say("更小", "Smaller") }]} onChange={(level) => change({ level })} />
        </Field>
      </If>
      <If when={shrinking()}>
        <Field label={say("分辨率", "Resolution")}>
          <Choices label={say("分辨率", "Resolution")} value={options().height} options={[{ value: "0", title: say("不变", "Unchanged") }, { value: "1080", title: "1080p" }, { value: "720", title: "720p" }, { value: "480", title: "480p" }]} onChange={(height) => change({ height })} />
        </Field>
      </If>
      <If when={shrinking()}>
        <Field label={say("编码", "Codec")}>
          <Choices label={say("编码", "Codec")} value={options().hevc} options={[{ value: "h264", title: say("H.264，兼容性好", "H.264, plays anywhere") }, { value: "hevc", title: say("HEVC，更小", "HEVC, smaller") }]} onChange={(hevc) => change({ hevc })} />
        </Field>
      </If>
    </Files>
  );
}
