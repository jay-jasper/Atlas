// 提词窗长什么样、听哪种话。大窗口里点“字和样子”弹出来的，和设置页里的，是同一套。
import { Act, audio, fade, page, perform, say, speech, SettingGroup, SettingRow, SettingsPage, Segments, Toggle } from "atlas-sdk";
import { platform, resource, Text, View } from "nsh";
import { Slide } from "../shared/Controls";
import { Device } from "../shared/Device";
import { change, now, type Options, recheck } from "./prompter";

const set = (next: Partial<Options>) => void perform(() => change(next));
/** 一根拉杆，右边写着现在是多少。 */
function Pull(props: { title: string; from: number; to: number; step: number; value: number; show: string; onChange: (value: number) => void }) {
  const wide = () => props.to - props.from;
  return (
    <SettingRow title={props.title}>
      <View style={{ width: 190, gap: 10, flexDirection: "row", alignItems: "center" }}>
        <Slide label={props.title} value={(props.value - props.from) / wide()} step={props.step / wide()} onChange={(part) => props.onChange(Math.round((props.from + part * wide()) / props.step) * props.step)} />
        <Text style={{ width: 38, fontSize: 12, textAlign: "right", fontVariant: ["tabular-nums"], color: page().sub }}>{props.show}</Text>
      </View>
    </SettingRow>
  );
}
export function Dress() {
  return (
    <>
      <Pull title={say("文字大小", "Text size")} from={16} to={72} step={2} value={now().size} show={String(now().size)} onChange={(size) => set({ size })} />
      <SettingRow title={say("行距", "Line spacing")}><Segments label={say("行距", "Line spacing")} value={String(now().gap)} options={[{ value: "1.2", title: say("紧", "Tight") }, { value: "1.4", title: say("中", "Normal") }, { value: "1.7", title: say("松", "Loose") }]} onChange={(gap) => set({ gap: Number(gap) })} /></SettingRow>
      <SettingRow title={say("对齐", "Alignment")}><Segments label={say("对齐", "Alignment")} value={now().align} options={[{ value: "left", title: say("靠左", "Left") }, { value: "center", title: say("居中", "Center") }]} onChange={(align) => set({ align })} /></SettingRow>
      <Pull title={say("背景深浅", "Background darkness")} from={0.3} to={1} step={0.05} value={now().back} show={`${Math.round(now().back * 100)}%`} onChange={(back) => set({ back })} />
      <SettingRow title={say("左右镜像", "Mirror")} note={say("用于反光玻璃提词镜", "For a teleprompter with a mirror glass")}><Toggle bare label={say("左右镜像", "Mirror")} value={now().mirror} onChange={(mirror) => set({ mirror })} /></SettingRow>
      <SettingRow title={say("开始前倒数 3 秒", "Count down 3 seconds")}><Toggle bare label={say("开始前倒数 3 秒", "Count down 3 seconds")} value={now().count} onChange={(count) => set({ count })} /></SettingRow>
      <If when={!now().docked}><SettingRow title={say("提词窗已移动", "The prompter was moved")}><Act title={say("移回摄像头旁边", "Move back to the camera")} onPress={() => set({ docked: true })} /></SettingRow></If>
    </>
  );
}
const FIRST_LANGUAGES = ["zh-CN", "en-US", "yue-CN", "zh-TW", "ja-JP", "ko-KR"];
/** 工具的设置页：样子、快捷键由 Atlas 的零件画，中间是自己的。 */
export function Prefs() {
  const languages = resource(() => (platform.os === "windows" ? [] : speech.languages().catch(() => [])));
  const mics = resource(() => audio.mics().catch(() => []));
  const rank = (id: string) => (FIRST_LANGUAGES.indexOf(id) + 1 || FIRST_LANGUAGES.length + 1);
  /** 选过的拔掉了、没列出来，也写着，不然看着像没选。 */
  const options = (first: string, all: { id: string; name: string }[] | undefined, chosen: string) => {
    const made = [{ value: "", title: first }, ...(all ?? []).map((one) => ({ value: one.id, title: one.name }))];
    return made.some((one) => one.value === chosen) ? made : [...made, { value: chosen, title: all ? say("所选设备未连接", "Chosen device, not connected") : chosen }];
  };
  return (
    <SettingsPage>
      <SettingGroup title={platform.os === "windows" ? say("出声时滚动", "While I talk") : say("跟读", "Follow me")}>
        <If when={platform.os !== "windows"}><SettingRow title={say("朗读语言", "Spoken language")}><Device label={say("朗读语言", "Spoken language")} value={now().language} options={options(say("根据稿子判断", "Based on the script"), [...(languages() ?? [])].sort((a, b) => rank(a.id) - rank(b.id)), now().language)} onChange={(language) => void perform(async () => { await change({ language }); recheck(); })} /></SettingRow></If>
        <SettingRow title={say("麦克风", "Microphone")} note={now().mic ? null : say("连接蓝牙耳机时使用电脑自带的麦克风，声音更清晰", "Uses the built-in microphone when a Bluetooth headset is connected, for clearer sound")}><Device label={say("麦克风", "Microphone")} value={now().mic} options={options(say("自动", "Automatic"), mics(), now().mic)} onChange={(mic) => set({ mic })} /></SettingRow>
      </SettingGroup>
      <SettingGroup title={say("提词窗", "Prompter")}><Dress /></SettingGroup>
    </SettingsPage>
  );
}
/** 弹出来的那块用的底。 */
export const popup = () => ({ width: 380, borderRadius: 16, paddingHorizontal: 18, paddingVertical: 8, backgroundColor: page().water, boxShadow: `0 0 0 1px ${fade(page().text, 0.1)}, 0 16px 44px rgba(0, 0, 0, 0.28)` });
