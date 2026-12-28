import { activity, Button, Choices, colors, Field, notify, openCommand, program, type Running, say, setChrome, toast, Toggle, tool, tools } from "atlas-sdk";
import { effect, resource, Scroll, signal, Text, View } from "nsh";
import { nameOf } from "../shared/files";
import { saved } from "../shared/saved";
import { clock } from "../shared/units";

const options = saved("options", { system: true, app: "", mic: "", split: false });
const now = signal<{ names: string[]; levels: number[]; at: number; paused: boolean; saving: boolean } | null>(null);
const made = signal<string[]>([]);
let helper: Running | undefined;
interface Sources { mics: { id: string; name: string }[]; apps: { id: string; name: string }[] }

const busy = (at: number, paused: boolean) => activity.set({ id: "sound", title: paused ? say("录音暂停了", "Recording paused") : say("正在录音", "Recording"), since: paused ? undefined : Date.now() - at * 1000, command: "show" });
async function start(): Promise<void> {
  if (helper) return;
  const o = await options.ready;
  const found = await program.json<Sources>("voicerec", ["sources"]);
  const sources = [
    ...(o.app ? [{ kind: "app", id: o.app, name: found.apps.find((a) => a.id === o.app)?.name ?? o.app }] : o.system ? [{ kind: "system", name: say("电脑的声音", "System audio") }] : []),
    ...(o.mic ? [{ kind: "mic", ...(o.mic === "usual" ? {} : { id: o.mic }), name: say("麦克风", "Microphone") }] : []),
  ];
  if (!sources.length) {
    openCommand("show");
    return toast(say("先选要录什么", "Choose what to record first"), true);
  }
  made.set([]);
  helper = await program.start<{ began?: boolean; names?: string[]; levels?: number[]; at?: number; paused?: boolean; saving?: boolean; files?: string[]; because?: string; problem?: string }>("voicerec", ["record"], {
    message(m) {
      if (m.began) { now.set({ names: m.names!, levels: m.names!.map(() => -60), at: 0, paused: false, saving: false }); busy(0, false); }
      if (m.levels && now()) now.set({ ...now()!, levels: m.levels, at: m.at! });
      if (m.paused !== undefined && now()) { now.set({ ...now()!, paused: m.paused }); busy(now()!.at, m.paused); }
      if (m.saving && now()) now.set({ ...now()!, saving: true });
      if (m.files) {
        made.set(m.files);
        if (m.because) void notify({ id: "sound", title: say(`录音停了：${m.because}`, `Recording stopped: ${m.because}`), body: say("前面的已经存好", "What was recorded is saved"), command: "show" });
        else toast(say("已存到 音乐/Atlas", "Saved to Music/Atlas"));
      }
      if (m.problem) toast(m.problem, true);
    },
    end({ err }) {
      helper = undefined;
      now.set(null);
      activity.end("sound");
      if (err.trim()) toast(err.trim(), true);
    },
  });
  await helper.send({ do: "start", sources, split: o.split });
}
const say_ = (what: string) => async () => void (await helper?.send({ do: what }));
const toggle = () => (helper ? say_("stop")() : start());
// 上次没录完的，这次打开时存好
const rescued = resource(() => program.json<string[]>("voicerec", ["recover"], { seconds: 600 }).then((files) => { if (files.length) { made.set(files); toast(say("上次没录完的已经存好", "The unfinished recording was saved")); } return files.length; }));

function Show() {
  void rescued();
  const found = resource(() => program.json<Sources>("voicerec", ["sources"]));
  const more = resource(() => tools.can(["atlas.denoise/clean", "atlas.transcribe/make"]));
  const change = (next: Partial<ReturnType<typeof options>>) => void options.set({ ...options(), ...next });
  const chrome = () => ({
    search: false, title: say("录音", "Record audio"),
    actions: now()
      ? [{ title: say("停止并存好", "Stop and save"), shortcut: "mod+enter", run: say_("stop") }, { title: now()!.paused ? say("继续", "Resume") : say("暂停", "Pause"), shortcut: "mod+p", run: say_("pause") }]
      : [{ title: say("开始录音", "Start recording"), shortcut: "mod+enter", run: start }],
  });
  const small = { fontSize: 13, lineHeight: 20, color: colors().sub } as const;
  effect(() => setChrome(chrome()));
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ padding: 24, gap: 18 }}>
        <If when={now()} else={
          <View style={{ gap: 18 }}>
            <View style={{ flexDirection: "row", gap: 20, flexWrap: "wrap" }}>
              <Field label={say("录电脑里的声音", "Computer sound")}>
                <Choices label={say("录电脑里的声音", "Computer sound")} value={options().app || (options().system ? "all" : "none")} options={[{ value: "all", title: say("全部", "Everything") }, { value: "none", title: say("不录", "Off") }, ...(found()?.apps ?? []).map((a) => ({ value: a.id, title: say(`只录 ${a.name}`, `Only ${a.name}`) }))]} onChange={(v) => change({ system: v === "all", app: v === "all" || v === "none" ? "" : v })} />
              </Field>
              <Field label={say("麦克风", "Microphone")}>
                <Choices label={say("麦克风", "Microphone")} value={options().mic} options={[{ value: "", title: say("不录", "Off") }, { value: "usual", title: say("系统现在用的", "System default") }, ...(found()?.mics ?? []).map((m) => ({ value: m.id, title: m.name }))]} onChange={(mic) => change({ mic })} />
              </Field>
            </View>
            <Toggle label={say("分开存", "Separate tracks")} note={say("电脑和麦克风各一个文件，另外给一个合在一起的", "One file each for computer and microphone, plus a mix")} value={options().split} onChange={(split) => change({ split })} />
            <Button title={say("开始录音", "Start recording")} onPress={() => void start()} />
            <If when={made().length}>
              <View style={{ gap: 10 }}>
                <Text style={{ fontSize: 14, color: colors().text }}>{say(`录好了：${nameOf(made()[0]!)}`, `Saved: ${nameOf(made()[0]!)}`)}</Text>
                <View style={{ flexDirection: "row", gap: 10, flexWrap: "wrap" }}>
                  <Button title={say("播放", "Play")} onPress={() => void program.json("voicerec", ["play", made()[0]!])} />
                  <Button title={say("在访达里显示", "Show in Finder")} onPress={() => void program.json("voicerec", ["reveal", ...made()])} />
                  <If when={more()?.includes("atlas.denoise/clean")}><Button title={say("去掉噪声", "Remove noise")} onPress={() => void tools.open("atlas.denoise/clean", { files: made() })} /></If>
                  <If when={more()?.includes("atlas.transcribe/make")}><Button title={say("转成文字", "Transcribe")} onPress={() => void tools.open("atlas.transcribe/make", { files: made().slice(0, 1) })} /></If>
                </View>
              </View>
            </If>
          </View>
        }>
          {(one) => (
            <View style={{ gap: 18 }}>
              <Text accessibilityLiveRegion="none" style={{ fontSize: 40, fontWeight: 300, fontVariant: ["tabular-nums"], color: colors().text }}>{clock(one().at)}</Text>
              <Each of={one().names}>
                {(name, n) => (
                  <View style={{ gap: 6 }}>
                    <Text style={small}>{name()}</Text>
                    <View style={{ height: 8, borderRadius: 4, overflow: "hidden", backgroundColor: colors().selected }}><View style={{ height: 8, width: `${Math.max(0, (one().levels[n()] ?? -60) + 60) / 0.6}%`, backgroundColor: "#30a46c" }} /></View>
                  </View>
                )}
              </Each>
              <If when={one().saving} else={
                <View style={{ flexDirection: "row", gap: 10 }}>
                  <Button title={say("停止并存好", "Stop and save")} onPress={() => void say_("stop")()} />
                  <Button title={one().paused ? say("继续", "Resume") : say("暂停", "Pause")} onPress={() => void say_("pause")()} />
                </View>
              }><Text style={small}>{say("正在存", "Saving")}</Text></If>
              <Text style={small}>{say("收起来也会接着录", "Recording continues if you close this")}</Text>
            </View>
          )}
        </If>
      </View>
    </Scroll>
  );
}
tool({ show: { view: () => <Show /> }, toggle: { run: toggle }, pause: { run: say_("pause") } });
