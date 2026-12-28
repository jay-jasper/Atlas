import { Choices, Field, say, TextField, tool } from "atlas-sdk";
import { Files } from "../shared/files";
import { saved } from "../shared/saved";

const options = saved("options", { job: "shrink", level: "0.055", limit: "", height: "0", hevc: "h264" });

function Shrink(props: { given?: string[] }) {
  const change = (next: Partial<ReturnType<typeof options>>) => void options.set({ ...options(), ...next });
  const limit = () => (options().limit.trim() ? Number(options().limit) : 0);
  const shrinking = () => options().job === "shrink";
  return (
    <Files
      program="vidsmall"
      given={props.given}
      title={say("视频压缩", "Video compressor")}
      types={["mp4", "mov", "m4v", "3gp", "avi", "mpg", "mpeg", "mts", "m2ts"]}
      hint={say("把视频拖进来，或者先在访达里选好再打开", "Drop videos here, or select them in Finder first")}
      go={() => (shrinking() ? say("压缩", "Compress") : say("取出声音", "Extract sound"))}
      problem={() => (Number.isFinite(limit()) && limit() >= 0 ? "" : say("大小要写数字", "The size must be a number"))}
      options={() => ({ job: options().job, level: Number(options().level), limit: limit(), height: Number(options().height), hevc: options().hevc === "hevc" })}
    >
      <Field label={say("要什么", "Output")}>
        <Choices label={say("要什么", "Output")} value={options().job} options={[{ value: "shrink", title: say("小一些的 MP4", "A smaller MP4") }, { value: "sound", title: say("只要声音", "Sound only") }]} onChange={(job) => change({ job })} />
      </Field>
      <If when={shrinking()}>
        <TextField testID="limit" label={say("不超过多少 MB，空着就按画质", "Keep it under this many MB. Leave empty to go by quality")} value={options().limit} onChange={(v) => change({ limit: v })} placeholder="25" />
      </If>
      <If when={shrinking()}>
        <Field label={say("画质", "Quality")}>
          <Choices label={say("画质", "Quality")} value={options().level} options={[{ value: "0.09", title: say("更清楚", "Sharper") }, { value: "0.055", title: say("推荐", "Recommended") }, { value: "0.03", title: say("更小", "Smaller") }]} onChange={(level) => change({ level })} />
        </Field>
      </If>
      <If when={shrinking()}>
        <Field label={say("画面大小", "Picture size")}>
          <Choices label={say("画面大小", "Picture size")} value={options().height} options={[{ value: "0", title: say("不变", "Keep") }, { value: "1080", title: "1080p" }, { value: "720", title: "720p" }, { value: "480", title: "480p" }]} onChange={(height) => change({ height })} />
        </Field>
      </If>
      <If when={shrinking()}>
        <Field label={say("编码", "Codec")}>
          <Choices label={say("编码", "Codec")} value={options().hevc} options={[{ value: "h264", title: say("H.264，什么都能放", "H.264, plays anywhere") }, { value: "hevc", title: say("HEVC，更小", "HEVC, smaller") }]} onChange={(hevc) => change({ hevc })} />
        </Field>
      </If>
    </Files>
  );
}
tool({ shrink: { view: ({ files }) => <Shrink given={files} /> } });
