// 调字幕：左边是全部字幕，时间一改马上看到；右边是能调的。原来的文件不动，存成新的。
import { accent, DeskBar, fade, Nothing, page as colors, say, Sheet } from "atlas-sdk";
import { type JSX, List, Scroll, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Device } from "../shared/Device";
import { nameOf } from "../shared/files";
import { OFFLINE } from "../shared/languages";
import { Download, WINDOWS } from "../shared/models";
import { type Cue, type Doc, moved, rates, stamp } from "./cues";
import { docs, format, language, refused, seconds, shift, speed, subs, tongue } from "./desk";
import { Go, Going, wrong } from "./Room";

const Head = (props: { children: string }) => <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: colors().text }}>{props.children}</Text>;
const Small = (props: { children: string }) => <Text style={{ fontSize: 12, lineHeight: 17, color: colors().sub }}>{props.children}</Text>;

export function Tuning() {
  const path = () => subs.current()!;
  const doc = () => { const d = docs()[path()]; return d && "cues" in d ? d : null; };
  const broken = () => { const d = docs()[path()]; return d && "failed" in d ? d.failed : ""; };
  const n = () => subs.todo().length;
  const by = () => (Number.isFinite(seconds()) ? seconds() : 0);
  const changed = () => by() !== 0 || speed() !== "1";
  const place = (cue: Cue) => moved(cue, by(), Number(speed()));
  const lost = () => (changed() ? (doc()?.cues.filter((c) => !place(c)).length ?? 0) : 0);
  const made = () => subs.results()[path()];
  const note = () => { const d = doc(); return d ? `${d.format.toUpperCase()}${say("，", ", ")}${say(`${d.cues.length} 条`, `${d.cues.length} ${d.cues.length === 1 ? "line" : "lines"}`)}` : ""; };
  const told = () => {
    const m = made();
    if (subs.failed() || refused() || m?.failed) return { text: subs.failed() || refused() || m!.failed!, bad: true };
    if (m?.out) return { text: say(`已保存：${nameOf(m.out)}`, `Saved as ${nameOf(m.out)}`) + (m.note ? `${say("。", ". ")}${m.note}` : "") };
    if (lost()) return { text: say(`有 ${lost()} 条移到了开头之前，保存时会移除`, `${lost()} ${lost() === 1 ? "line ends" : "lines end"} before the start and will be left out`) };
    return { text: doc()?.note ?? "" };
  };
  return (
    <View style={{ flex: 1 }}>
      <DeskBar title={say("调整字幕", "Subtitles")} note={`${nameOf(path())}  ${note()}`}>
        <Go of={subs} title={n() > 1 ? say(`保存 ${n()} 个新文件`, `Save ${n()} new files`) : say("保存为新文件", "Save as new file")} />
      </DeskBar>
      <View style={{ flex: 1, minHeight: 0, flexDirection: "row", paddingLeft: 22, paddingBottom: 20 }}>
        <Sheet style={{ flex: 1, minWidth: 0 }}>
          <If when={subs.busy()}><View style={{ padding: 20, borderBottomWidth: 1, borderColor: colors().shore }}><If when={!tongue.now()} else={<Download of={tongue} note={say("下载完成后会继续翻译并保存", "Translating and saving continue when the download finishes")} />}><Going of={subs} label={say("保存为新文件", "Save as new file")} /></If></View></If>
          <If when={told().text}><Text accessibilityLiveRegion="polite" style={{ paddingHorizontal: 18, paddingVertical: 11, fontSize: 13, lineHeight: 18, borderBottomWidth: 1, borderColor: colors().shore, color: told().bad ? wrong() : colors().text }}>{told().text}</Text></If>
          <If when={doc()} else={<If when={broken()}><Nothing symbol="exclamationmark.triangle" title={say("无法打开此字幕", "Couldn’t open these subtitles")} note={broken()} /></If>}>
            {(d) => <Lines doc={d()} place={place} changed={changed()} />}
          </If>
        </Sheet>
        <Scroll style={{ width: 272 }}><View style={{ paddingHorizontal: 20, gap: 24, opacity: subs.busy() ? 0.45 : 1, pointerEvents: subs.busy() ? "none" : "auto" }}><Controls doc={doc()} place={place} changed={changed()} /></View></Scroll>
      </View>
    </View>
  );
}

function Lines(props: { doc: Doc; place: (cue: Cue) => [number, number] | null; changed: boolean }) {
  return (
    <List each={props.doc.cues} estimatedItemSize={44} style={{ flex: 1 }}>
      {(cue) => {
        const now = () => props.place(cue());
        return (
          <View style={{ minHeight: 40, paddingHorizontal: 18, paddingVertical: 10, gap: 16, flexDirection: "row", borderBottomWidth: 1, borderColor: colors().shore, opacity: now() ? 1 : 0.45 }}>
            <View style={{ width: 84, gap: 2 }}>
              <Text style={{ fontSize: 13, lineHeight: 19, fontVariant: ["tabular-nums"], fontWeight: props.changed ? 600 : 400, color: props.changed && now() ? accent() : colors().sub }}>{now() ? stamp(now()![0]) : say("已移除", "Left out")}</Text>
              <If when={props.changed}><Text style={{ fontSize: 11, fontVariant: ["tabular-nums"], textDecorationLine: "line-through", color: colors().sub }}>{stamp(cue()[0])}</Text></If>
            </View>
            <Text style={{ flex: 1, fontSize: 14, lineHeight: 20, userSelect: "text", color: colors().text }}>{cue()[2]}</Text>
          </View>
        );
      }}
    </List>
  );
}

function Controls(props: { doc: Doc | null; place: (cue: Cue) => [number, number] | null; changed: boolean }) {
  const set = (one: { set: (value: string) => void }, value: string) => { one.set(value); subs.again(); };
  const nudge = (by: number) => { const next = Math.round(((Number.isFinite(seconds()) ? seconds() : 0) + by) * 1000) / 1000; set(shift, next ? String(next) : ""); };
  const Step = (one: { by: number }) => (
    <View role="button" accessibilityLabel={one.by > 0 ? say(`延后 ${one.by} 秒`, `Later by ${one.by} s`) : say(`提前 ${-one.by} 秒`, `Earlier by ${-one.by} s`)} onPress={() => nudge(one.by)} hoverStyle={{ backgroundColor: colors().shore }} activeStyle={{ opacity: 0.65 }} style={{ width: 40, height: 28, borderRadius: 9, alignItems: "center", justifyContent: "center", backgroundColor: colors().selected }}>
      <Text style={{ fontSize: 12, fontVariant: ["tabular-nums"], color: colors().text }}>{one.by > 0 ? `+${one.by}` : `−${-one.by}`}</Text>
    </View>
  );
  const Part = (one: { title: string; children?: JSX.Element }) => <View style={{ gap: 9 }}><Head>{one.title}</Head>{one.children}</View>;
  /** 头尾两条变成了几点，对着视频一核就知道。 */
  const ends = () => {
    const cues = props.doc?.cues ?? [];
    return (cues.length > 1 ? [cues[0]!, cues.at(-1)!] : cues).map((cue, i) => ({ name: i ? say("最后一条", "Last line") : say("第一条", "First line"), old: stamp(cue[0]), now: props.place(cue) }));
  };
  return (
    <>
      <Part title={say("整体延后的秒数", "Delay in seconds")}>
        <View style={{ gap: 5, flexDirection: "row", alignItems: "center" }}>
          <Step by={-0.5} /><Step by={-0.1} />
          <Input
            testID="shift" accessibilityLabel={say("延后的秒数，提前请输入负数", "Delay in seconds. Use minus for earlier")} placeholder="0" autoCorrect={false} value={shift()} onChange={({ value }) => set(shift, value)}
            style={{ flex: 1, minWidth: 0, height: 28, textAlign: "center", paddingHorizontal: 4, borderRadius: 9, fontSize: 13, color: colors().text, placeholderColor: colors().sub, backgroundColor: colors().selected }}
          />
          <Step by={0.1} /><Step by={0.5} />
        </View>
        <Small>{Number.isFinite(seconds()) ? say("字幕出现过早时输入正数，过晚时输入负数", "Use a positive number if the subtitles come too early, or a negative one if they come too late") : say("请输入 1.5 或 -2 这样的秒数", "Enter seconds like 1.5 or -2")}</Small>
      </Part>
      <Part title={say("时间偏差越来越大", "Timing drifts over time")}>
        <View style={{ flexDirection: "row" }}><Device label={say("更改帧率", "Change frame rate")} value={speed()} options={rates()} onChange={(v) => set(speed, v)} /></View>
        <Small>{say("通常是帧率不一致。请选择一种，再检查最后一条是否对齐。", "Usually the frame rates differ. Choose one and check whether the last line matches.")}</Small>
      </Part>
      <If when={props.changed && props.doc}>
        <View style={{ paddingVertical: 11, paddingHorizontal: 13, gap: 7, borderRadius: 11, backgroundColor: fade(accent(), 0.1) }}>
          <Each of={ends()}>
            {(one) => (
              <View style={{ gap: 6, flexDirection: "row", alignItems: "center" }}>
                <Text style={{ flex: 1, fontSize: 12, color: colors().text }}>{one().name}</Text>
                <Text style={{ fontSize: 12, fontVariant: ["tabular-nums"], textDecorationLine: "line-through", color: colors().sub }}>{one().old}</Text>
                <Text style={{ minWidth: 58, textAlign: "right", fontSize: 12, fontWeight: 600, fontVariant: ["tabular-nums"], color: colors().text }}>{one().now ? stamp(one().now![0]) : say("已移除", "Left out")}</Text>
              </View>
            )}
          </Each>
        </View>
      </If>
      <Part title={say("保存为", "Save as")}>
        <View style={{ flexDirection: "row" }}><Device label={say("保存为", "Save as")} value={format()} options={[{ value: "", title: say("原格式", "Same format") }, ...["srt", "ass", "vtt"].map((value) => ({ value, title: value.toUpperCase() })), { value: "txt", title: say("仅文字", "Text only") }]} onChange={(v) => set(format, v)} /></View>
      </Part>
      <Part title={say("在每条下方添加译文", "Add a translation below each line")}>
        <View style={{ flexDirection: "row" }}><Device label={say("翻译为", "Translate to")} value={language()} options={[{ value: "", title: say("无", "None") }, ...OFFLINE]} onChange={(v) => set(language, v)} /></View>
        <Small>{WINDOWS ? say("在本机离线翻译，目前只支持中文和英文互译。首次使用需要下载翻译模型（约 80–120 MB）。", "Translated offline on this PC. Only Chinese and English are supported for now. The first time, a translation model (about 80–120 MB) needs to be downloaded.") : say("使用系统自带的离线翻译。首次使用某种语言时，系统可能会询问是否下载。", "Uses the offline system translator. macOS may ask to download a language the first time")}</Small>
      </Part>
      <If when={subs.files().length > 1}><Small>{say(`这些设置适用于全部 ${subs.files().length} 个字幕文件`, `These settings apply to all ${subs.files().length} files`)}</Small></If>
    </>
  );
}
