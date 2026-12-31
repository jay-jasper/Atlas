import { Choices, colors, Field, media, say, TextField } from "atlas-sdk";
import { effect, Image, signal, Text, View } from "nsh";
import { Files } from "../shared/files";
import { saved } from "../shared/saved";
import { Timeline } from "../shared/Timeline";
import { sizeText } from "../shared/units";

const options = saved("gif", { fps: "12", width: "640", speed: "1", most: "" });
interface Info {
  seconds: number;
  width: number;
  height: number;
}
export function Gif(props: { given?: string[] }) {
  const change = (next: Partial<ReturnType<typeof options>>) => void options.set({ ...options(), ...next });
  const file = signal("");
  const info = signal<Info | null>(null);
  const range = signal<[number, number]>([0, 0]);
  const crop = signal("whole");
  const about = signal<{ bytes: number; count: number; width: number; image: string } | null>(null);
  const problem = signal("");
  const open = async (paths: string[]) => {
    // 一次剪一个；拖进来好几个就都整段转
    const one = paths.length === 1 ? paths[0]! : "";
    if (one === file()) return;
    file.set(one);
    info.set(null);
    about.set(null);
    problem.set("");
    if (!one) return;
    try {
      const { seconds, width, height } = await media.info(one);
      if (file() !== one) return;
      if (!width || !height) throw new Error(say("这个文件里没有画面", "There’s no video in this file"));
      range.set([0, seconds]);
      info.set({ seconds, width, height });
    } catch (error) {
      if (file() === one) problem.set((error as Error).message);
    }
  };
  /** 裁剪写占画面的比例，从中间裁。 */
  const box = () => {
    const { width: w, height: h } = info() ?? { width: 1, height: 1 };
    const want = { whole: 0, square: 1, wide: 16 / 9, tall: 9 / 16 }[crop()] ?? 0;
    if (!want) return undefined;
    const now = w / h;
    return now > want ? { x: (1 - want / now) / 2, y: 0, width: want / now, height: 1 } : { x: 0, y: (1 - now / want) / 2, width: 1, height: now / want };
  };
  const plan = () => ({
    fps: Number(options().fps), width: Number(options().width), speed: Number(options().speed), crop: info() ? box() : undefined,
    ...(info() ? { from: range()[0], to: range()[1] } : {}),
  });
  let round = 0;
  effect(() => {
    const now = plan();
    if (!file() || !info()) return;
    const mine = ++round;
    // 拖的时候不算，停下来再算
    setTimeout(() => {
      if (mine !== round) return;
      media.guess(file(), now).then(
        (found) => mine === round && (about.set(found), problem.set("")),
        (error: Error) => mine === round && problem.set(error.message),
      );
    }, 350);
  });
  const pick = (label: string, value: string, all: [string, string][], onChange: (v: string) => void) => (
    <Field label={label}><Choices label={label} value={value} options={all.map(([v, title]) => ({ value: v, title }))} onChange={onChange} /></Field>
  );
  const most = () => Number(options().most) * 1_000_000;
  return (
    <Files
      make={async (path, onStop, onProgress) => {
        const job = media.convert(path, { as: "gif", ...plan(), under: most() || undefined, onProgress });
        onStop(job.stop);
        const made = await job;
        return { out: made.path, note: `${sizeText(made.size)}${say("，", ", ")}${made.width} px` };
      }}
      given={props.given}
      title={say("视频转 GIF", "Video to GIF")}
      types={["mp4", "mov", "m4v"]}
      hint={say("把视频拖进来，或者先在访达里选好再打开", "Drop a video here, or select one in Finder first")}
      go={(n) => (n > 1 ? say(`转换 ${n} 个`, `Convert ${n}`) : say("做成 GIF", "Make GIF"))}
      problem={() => (options().most && !(Number(options().most) > 0) ? say("大小要写大于 0 的数字", "The size must be a number above 0") : "")}
      onFiles={(paths) => void open(paths)}
    >
      <If when={problem()}><Text style={{ fontSize: 13, color: colors().text }}>{problem()}</Text></If>
      <If when={info()}>
        {(now) => (
          <View style={{ gap: 12 }}>
            <If when={about()?.image}>{(src) => <Image src={src()} accessibilityLabel={say("第一帧", "First frame")} style={{ alignSelf: "center", width: 320, height: 180, objectFit: "contain" }} />}</If>
            <Timeline<[number, number]> label={say("留下", "Keep")} startLabel={say("开头", "Start")} length={now().seconds} value={range()} onChange={(v) => range.set(v)} />
            <Text style={{ fontSize: 13, color: colors().text }}>
              {!about() ? say("正在估大小", "Estimating the size") : most() > 0 && about()!.bytes > most()
                ? say(`约 ${sizeText(about()!.bytes)}，会自动缩小到 ${options().most} MB 以内`, `About ${sizeText(about()!.bytes)}. It will be shrunk to fit ${options().most} MB`)
                : say(`约 ${sizeText(about()!.bytes)}，${about()!.count} 帧`, `About ${sizeText(about()!.bytes)}, ${about()!.count} frames`)}
            </Text>
          </View>
        )}
      </If>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 16 }}>
        {pick(say("宽", "Width"), options().width, [["320", "320 px"], ["480", "480 px"], ["640", "640 px"], ["800", "800 px"], ["1200", "1200 px"]], (width) => change({ width }))}
        {pick(say("每秒几帧", "Frames per second"), options().fps, [["8", "8"], ["12", "12"], ["20", "20"], ["33", "33"]], (fps) => change({ fps }))}
        {pick(say("快慢", "Speed"), options().speed, [["0.5", "0.5×"], ["1", "1×"], ["1.5", "1.5×"], ["2", "2×"], ["4", "4×"]], (speed) => change({ speed }))}
        <If when={info()}>{pick(say("裁剪", "Crop"), crop(), [["whole", say("不裁", "None")], ["square", "1:1"], ["wide", "16:9"], ["tall", "9:16"]], (v) => crop.set(v))}</If>
        <View style={{ width: 130 }}><TextField testID="most" label={say("不超过几 MB", "At most, in MB")} value={options().most} onChange={(v) => change({ most: v })} placeholder={say("不限", "No limit")} /></View>
      </View>
    </Files>
  );
}
