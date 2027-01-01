import { activity, Choices, colors, Field, Form, say, setChrome, sounds, system, Toggle, tool } from "atlas-sdk";
import { platform, resource, Text } from "nsh";
import { saved } from "../shared/saved";

const mac = platform.os !== "windows";
// 两边自带的提示音不一样
const options = saved("options", mac ? { done: "Glass", failed: "Basso", focus: true } : { done: "Windows Notify", failed: "Windows Error", focus: true });
let last = 0;
const play = (name: string) => (name ? sounds.play(name, { quiet: options().focus }) : Promise.resolve(false));
function Setup() {
  setChrome({ search: false, title: say("声音反馈", "Sound feedback") });
  const names = resource(() => sounds.names());
  const focus = resource(() => system.focus().then((f) => ({ known: f !== null })));
  const change = (next: Partial<ReturnType<typeof options>>) => void options.set({ ...options(), ...next });
  const pick = (label: string, key: "done" | "failed") => (
    <Field label={label}>
      <Choices label={label} value={options()[key]} options={[{ value: "", title: say("无", "None") }, { value: "system", title: say("系统提示音", "System alert") }, ...(names() ?? []).map((n) => ({ value: n, title: n }))]} onChange={(name) => { change({ [key]: name }); if (name) void sounds.play(name); }} />
    </Field>
  );
  return (
    <Form>
      {pick(say("完成时", "When something finishes"), "done")}
      {pick(say("失败时", "When something fails"), "failed")}
      <Toggle
        label={say("专注模式期间静音", "Stay quiet during Focus")}
        note={focus()?.known === false ? !mac ? say("Atlas 目前无法获取专注状态，提示音仍会播放", "Atlas can’t check Focus right now, so sounds still play") : say("Atlas 目前无法获取专注模式状态。请在“系统设置 › 隐私与安全性 › 完全磁盘访问权限”里打开 Atlas。", "Atlas can’t check Focus right now. Turn on Atlas in System Settings › Privacy & Security › Full Disk Access.") : undefined}
        value={options().focus} onChange={(on) => change({ focus: on })}
      />
      <Text style={{ fontSize: 12, lineHeight: 18, color: colors().sub }}>{say("其他工具完成或失败时播放。音量和输出设备与系统设置里的提示音相同。", "Plays when another tool finishes or fails. Volume and output follow the alert sound in System Settings.")}</Text>
    </Form>
  );
}
tool({ setup: { view: () => <Setup /> } }, () => {
  void options.ready;
  activity.outcomes(({ failed }) => {
    // 一下来好几个，只响一次
    if (Date.now() - last < 700) return;
    last = Date.now();
    void play(failed ? options().failed : options().done);
  });
});
