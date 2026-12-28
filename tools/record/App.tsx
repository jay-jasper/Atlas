import { activity, Choices, closePanel, Field, Form, program, type Running, say, setChrome, toast, Toggle, tool, tools } from "atlas-sdk";
import { resource } from "nsh";
import { saved } from "../shared/saved";

const options = saved("options", { mic: "", camera: "", sound: true, fps: 60, wait: 3, after: "edit" });
let helper: Running | undefined;
let starting = false;

async function start(what: "area" | "screen"): Promise<void> {
  if (helper) return stop();
  if (starting) return;
  starting = true;
  closePanel();
  try {
    const o = await options.ready;
    // 装了编辑器，光标就单独存，到那里再画；没装就直接画进去
    const edit = o.after === "edit" && (await tools.can(["atlas.recedit/open"])).length > 0;
    helper = await program.start<{ began?: boolean; paused?: boolean; at?: number; said?: string; problem?: string; file?: string; because?: string } | null>("record", ["record"], {
      message(m) {
        if (!m) return;
        if (m.began) activity.set({ id: "record", title: say("正在录屏", "Recording the screen"), since: Date.now(), command: "stop" });
        if (m.paused !== undefined) activity.set({ id: "record", title: m.paused ? say("录屏暂停了", "Recording paused") : say("正在录屏", "Recording the screen"), since: m.paused ? undefined : Date.now() - (m.at ?? 0) * 1000, command: "stop" });
        if (m.said) toast(m.said);
        if (m.problem) toast(m.problem, true);
        if (m.file) void done(m.file, m.because ?? "", edit);
      },
      end({ err }) {
        helper = undefined;
        activity.end("record");
        if (err.trim()) toast(err.trim(), true);
      },
    });
    await helper.send({ do: "start", what, ...o, drawn: !edit });
  } finally {
    starting = false;
  }
}
async function done(file: string, because: string, edit: boolean): Promise<void> {
  if (because) toast(say(`录屏停了：${because}。前面的已经存好`, `Recording stopped: ${because}. What was recorded is saved`), true);
  if (edit && (await tools.open("atlas.recedit/open", { files: [file] }))) return;
  if (!because) toast(say("已存到 图片/Atlas", "Saved to Pictures/Atlas"));
  await program.json("record", ["reveal", file]);
}
const stop = async () => void (await helper?.send({ do: "stop" }));
const need = (what: string) => async () => {
  if (helper) await helper.send({ do: what });
  else toast(say("现在没有在录", "Nothing is being recorded"), true);
};
function Setup() {
  setChrome({ search: false, title: say("录屏设置", "Recording settings") });
  const devices = resource(() => program.json<{ cameras: { id: string; name: string }[]; mics: { id: string; name: string }[] }>("record", ["devices"]));
  const now = () => ({ ...options() });
  const change = (next: Partial<ReturnType<typeof options>>) => void options.set({ ...now(), ...next });
  const pick = (label: string, value: string, all: { value: string; title: string }[], onChange: (v: string) => void) => (
    <Field label={label}><Choices label={label} value={value} options={all} onChange={onChange} /></Field>
  );
  const named = (all?: { id: string; name: string }[]) => (all ?? []).map((d) => ({ value: d.id, title: d.name }));
  return (
    <Form>
      {pick(say("麦克风", "Microphone"), now().mic, [{ value: "", title: say("不录", "Off") }, ...named(devices()?.mics)], (mic) => change({ mic }))}
      <Toggle label={say("录电脑的声音", "Record computer audio")} value={now().sound} onChange={(sound) => change({ sound })} />
      {pick(say("摄像头小窗", "Camera bubble"), now().camera, [{ value: "", title: say("不要", "Off") }, ...named(devices()?.cameras)], (camera) => change({ camera }))}
      {pick(say("每秒几帧", "Frames per second"), String(now().fps), ["30", "60"].map((v) => ({ value: v, title: v })), (fps) => change({ fps: Number(fps) }))}
      {pick(say("开始前数几秒", "Countdown"), String(now().wait), [["0", say("不数", "None")], ["3", say("3 秒", "3 seconds")], ["5", say("5 秒", "5 seconds")]].map(([value, title]) => ({ value: value!, title: title! })), (wait) => change({ wait: Number(wait) }))}
      {pick(say("录完以后", "When finished"), now().after, [{ value: "edit", title: say("进编辑器", "Open the editor") }, { value: "file", title: say("直接存成视频", "Just save the video") }], (after) => change({ after }))}
    </Form>
  );
}
tool({
  area: { run: () => start("area") },
  screen: { run: () => start("screen") },
  stop: { run: need("stop") },
  pause: { run: need("pause") },
  mark: { run: need("mark") },
  setup: { view: () => <Setup /> },
});
