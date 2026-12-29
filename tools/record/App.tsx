import { Choices, Field, Form, say, setChrome, Toggle, tool } from "atlas-sdk";
import { resource } from "nsh";
import { change, choices, devices, need, options, start } from "./recorder";
import { Studio } from "./Studio";

function Setup() {
  setChrome({ search: false, title: say("录屏设置", "Recording settings") });
  const found = resource(devices);
  const pick = (label: string, value: string, all: { value: string; title: string }[], onChange: (v: string) => void) => (
    <Field label={label}><Choices label={label} value={value} options={all} onChange={onChange} /></Field>
  );
  return (
    <Form>
      {pick(say("麦克风", "Microphone"), options().mic, choices(found()?.mics, say("不录", "Off"), options().mic), (mic) => change({ mic }))}
      <Toggle label={say("录电脑的声音", "Record computer audio")} value={options().sound} onChange={(sound) => change({ sound })} />
      {pick(say("摄像头小窗", "Camera bubble"), options().camera, choices(found()?.cameras, say("不要", "Off"), options().camera), (camera) => change({ camera }))}
      {pick(say("每秒几帧", "Frames per second"), String(options().fps), ["30", "60"].map((v) => ({ value: v, title: v })), (fps) => change({ fps: Number(fps) }))}
      {pick(say("开始前数几秒", "Countdown"), String(options().wait), [["0", say("不数", "None")], ["3", say("3 秒", "3 seconds")], ["5", say("5 秒", "5 seconds")]].map(([value, title]) => ({ value: value!, title: title! })), (wait) => change({ wait: Number(wait) }))}
      {pick(say("录完以后", "When finished"), options().after, [{ value: "edit", title: say("进编辑器", "Open the editor") }, { value: "file", title: say("直接存成视频", "Just save the video") }], (after) => change({ after }))}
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
  studio: { window: { title: () => say("录像库", "Recording studio"), width: 1020, height: 780, minWidth: 760, minHeight: 580, view: () => <Studio /> } },
});
