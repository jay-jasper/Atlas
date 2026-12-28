import { Button, Choices, colors, Field, Form, say, setChrome, toast, Toggle, tool } from "atlas-sdk";
import { signal, Text } from "nsh";
import { Slide } from "../shared/Controls";
import { live } from "../shared/live";

const need = signal(false);
const keys = live<{ on: boolean; pack: string; volume: number; release: boolean }, { ready?: boolean; need?: boolean }>("keysound", { on: false, pack: "mxbrown", volume: 0.6, release: true }, (m) => {
  if (m.need) need.set(true);
  if (m.ready) need.set(false);
});
const PACKS = [
  { value: "mxbrown", title: say("茶轴", "Brown switches") }, { value: "mxblue", title: say("青轴", "Blue switches") }, { value: "holypanda", title: say("熊猫轴", "Holy Panda") },
  { value: "topre", title: say("静电容", "Topre") }, { value: "buckling", title: say("老式弹簧键盘", "Buckling spring") },
];
const toggle = async () => {
  await keys.change({ on: !keys.now().on });
  toast(keys.now().on ? say("键盘音效开了", "Key sounds on") : say("键盘音效关了", "Key sounds off"));
};
function Setup() {
  setChrome({ search: false, title: say("键盘音效", "Key sounds") });
  const change = (next: Partial<ReturnType<typeof keys.now>>) => void keys.change(next).then(() => keys.send({ ...keys.now(), sample: true }));
  const small = { fontSize: 12, lineHeight: 18, color: colors().sub } as const;
  return (
    <Form>
      <Toggle label={say("打字时有声音", "Play sounds while typing")} value={keys.now().on} onChange={(on) => void keys.change({ on })} />
      <If when={need() && keys.now().on}><Text accessibilityLiveRegion="polite" style={{ fontSize: 13, lineHeight: 20, color: colors().text }}>{say("在“系统设置 › 隐私与安全性 › 输入监控”里打开 Atlas，这里会自己接上", "Turn on Atlas in System Settings › Privacy & Security › Input Monitoring. Sounds start by themselves")}</Text></If>
      <Field label={say("音色", "Sound")}><Choices label={say("音色", "Sound")} value={keys.now().pack} options={PACKS} onChange={(pack) => change({ pack })} /></Field>
      <Field label={say("音量", "Volume")}><Slide value={keys.now().volume} step={0.05} label={say("音量", "Volume")} onChange={(volume) => change({ volume })} /></Field>
      <Toggle label={say("抬起时也响", "Sound on key release")} value={keys.now().release} onChange={(release) => change({ release })} />
      <Button title={say("听一下", "Play a sample")} onPress={() => void keys.send({ ...keys.now(), sample: true })} />
      <If when={keys.problem()}><Text style={small}>{keys.problem()}</Text></If>
      <Text style={small}>{say("只用来放声音，不记你按了什么。录音来自 kbsim（Thomas Lai，MIT 许可证）", "Only used to play sounds. What you type isn’t recorded. Recordings from kbsim by Thomas Lai, MIT license")}</Text>
    </Form>
  );
}
tool({ setup: { view: () => <Setup /> }, toggle: { run: toggle } }, () => void keys.start());
