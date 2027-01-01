import { audio, Button, Choices, colors, Field, files, openCommand, perform, say, setChrome, Toggle, tool, tools } from "atlas-sdk";
import { effect, resource, Scroll, Text, View } from "nsh";
import { nameOf } from "../shared/files";
import { clock } from "../shared/units";
import { keepBar, pick } from "./bar";
import { made, now, options, pause, recording, rescue, start, toggle } from "./session";

function Show() {
  void perform(() => rescue());
  const mics = resource(audio.mics);
  const apps = resource(audio.apps);
  const more = resource(() => tools.can(["atlas.denoise/clean", "atlas.transcribe/make"]));
  const change = (next: Partial<ReturnType<typeof options>>) => void options.set({ ...options(), ...next });
  /** 上次选的应用现在没出声也列着，不悄悄换掉。 */
  const listed = () => { const o = options(); return [...(apps() ?? []), ...(o.app && !apps()?.some((a) => a.id === o.app) ? [{ id: o.app, name: o.appName || o.app }] : [])]; };
  const chrome = () => ({
    search: false, title: say("录音", "Record audio"),
    actions: now()
      ? [{ title: say("停止并保存", "Stop and save"), shortcut: "mod+enter", run: toggle }, { title: now()!.paused ? say("继续", "Resume") : say("暂停", "Pause"), shortcut: "mod+p", run: pause }]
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
              <Field label={say("电脑声音", "Computer audio")}>
                <Choices label={say("电脑声音", "Computer audio")} value={options().app || (options().system ? "all" : "none")} options={[{ value: "all", title: say("全部", "Everything") }, { value: "none", title: say("不录", "Off") }, ...listed().map((a) => ({ value: a.id, title: say(`仅 ${a.name}`, `Only ${a.name}`) }))]} onChange={(v) => change({ system: v === "all", app: v === "all" || v === "none" ? "" : v, appName: listed().find((a) => a.id === v)?.name ?? "" })} />
              </Field>
              <Field label={say("麦克风", "Microphone")}>
                <Choices label={say("麦克风", "Microphone")} value={options().mic} options={[{ value: "", title: say("不录", "Off") }, { value: "usual", title: say("系统默认", "System default") }, ...(mics() ?? []).map((m) => ({ value: m.id, title: m.name }))]} onChange={(mic) => change({ mic })} />
              </Field>
            </View>
            <Toggle label={say("分轨保存", "Save separate tracks")} note={say("电脑声音和麦克风各保存一个文件，并另存一个混合文件", "Saves one file each for computer audio and the microphone, plus a mix")} value={options().split} onChange={(split) => change({ split })} />
            <Button title={say("开始录音", "Start recording")} onPress={() => void perform(start)} />
            <If when={made().length}>
              <View style={{ gap: 10 }}>
                <Text style={{ fontSize: 14, color: colors().text }}>{say(`已保存：${nameOf(made()[0]!)}`, `Saved: ${nameOf(made()[0]!)}`)}</Text>
                <View style={{ flexDirection: "row", gap: 10, flexWrap: "wrap" }}>
                  <Button title={say("播放", "Play")} onPress={() => void perform(() => files.launch(made()[0]!))} />
                  <Button title={say("在访达中显示", "Show in Finder")} onPress={() => void perform(() => files.reveal(made()))} />
                  <If when={more()?.includes("atlas.denoise/clean")}><Button title={say("去除噪声", "Remove noise")} onPress={() => void tools.open("atlas.denoise/clean", { files: made() })} /></If>
                  <If when={more()?.includes("atlas.transcribe/make")}><Button title={say("转为文字", "Transcribe")} onPress={() => void tools.open("atlas.transcribe/make", { files: made().slice(0, 1) })} /></If>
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
              <If when={one().saving !== null} else={
                <View style={{ flexDirection: "row", gap: 10 }}>
                  <Button title={say("停止并保存", "Stop and save")} onPress={() => void toggle()} />
                  <Button title={one().paused ? say("继续", "Resume") : say("暂停", "Pause")} onPress={() => pause()} />
                </View>
              }><Text style={small}>{say(`正在保存 ${Math.floor((one().saving ?? 0) * 100)}%`, `Saving ${Math.floor((one().saving ?? 0) * 100)}%`)}</Text></If>
              <Text style={small}>{say("关闭面板后仍会继续录音", "Recording continues after you close this panel")}</Text>
            </View>
          )}
        </If>
      </View>
    </Scroll>
  );
}
tool({
  show: { view: () => <Show /> }, toggle: { run: toggle }, pause: { run: pause },
  // 点菜单栏图标：录着就停，没录就打开录音页选录什么
  press: { run: () => (recording() ? toggle() : openCommand("show")) },
  pick: { run: (input) => pick(input.text ?? "") },
}, keepBar);
