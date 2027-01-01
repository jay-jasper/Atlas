import { Button, Choices, colors, Field, Form, perform, say, setChrome, toast, Toggle, tool } from "atlas-sdk";
import { Text } from "nsh";
import { Slide } from "../shared/Controls";
import { keepBar } from "./bar";
import { change, flip, now, type Options, packs, problem, resume, sample } from "./keys";

async function toggle(): Promise<void> {
  await flip();
  if (!problem()) toast(now().on ? say("键盘音效已打开", "Key sounds on") : say("键盘音效已关闭", "Key sounds off"));
}
function Setup() {
  setChrome({ search: false, title: say("键盘音效", "Key sounds") });
  const set = (next: Partial<Options>) => void perform(() => change(next));
  const small = { fontSize: 12, lineHeight: 18, color: colors().sub } as const;
  return (
    <Form>
      <Toggle label={say("打字时播放声音", "Play sounds while typing")} value={now().on} onChange={(on) => set({ on })} />
      <If when={problem()}><Text accessibilityLiveRegion="polite" style={{ fontSize: 13, lineHeight: 20, color: colors().text }}>{problem()}</Text></If>
      <If when={problem() && now().on}><Button title={say("重试", "Try again")} onPress={() => void perform(resume)} /></If>
      <Field label={say("音色", "Sound")}><Choices label={say("音色", "Sound")} value={now().pack} options={packs()} onChange={(pack) => set({ pack })} /></Field>
      <Field label={say("音量", "Volume")}><Slide value={now().volume} step={0.05} label={say("音量", "Volume")} onChange={(volume) => set({ volume })} /></Field>
      <Toggle label={say("松开按键时也播放", "Sound on key release")} value={now().release} onChange={(release) => set({ release })} />
      <Button title={say("试听", "Play a sample")} onPress={() => void perform(sample)} />
      <Text style={small}>{say("声音由 Atlas 播放，此工具无法得知你按了哪些键。录音来自 kbsim（Thomas Lai，MIT 许可证）。", "Atlas plays the sounds. This tool can’t see which keys you press. Recordings from kbsim by Thomas Lai, MIT license.")}</Text>
    </Form>
  );
}
tool({ setup: { view: () => <Setup /> }, toggle: { run: toggle } }, () => {
  keepBar();
  // 刚启动时没开成不弹提示，原因写在图标和设置里
  resume().catch((error: unknown) => console.warn(String(error)));
});
