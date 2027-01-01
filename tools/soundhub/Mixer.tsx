// 调音台。上面一排推子：左边是正在用声音的应用，右边是总音量和麦克风；下面是接着的设备，谁排前面谁先用。
import { accent, Act, BAR, Choices, Desk as Whole, DeskBar, fade, inkOn, Looks, Nothing, openInAtlas, page, perform, say, SettingGroup, SettingRow, Sheet, Shortcuts, Symbol, toast } from "atlas-sdk";
import { Image, type JSX, keymap, Scroll, signal, Text, View } from "nsh";
import { Slider, TitleBar } from "nsh/base";
import { Menu } from "nsh/desktop";
import { Slide } from "../shared/Controls";
import { adjusted, type App, apps, change, current, type Device, devices, loaded, lock, mac, MOST, moveUp, of, outputs, percent, resetAll, setDevice, setLock, setSoft, soft, toggleMic, tooOld, type Want, watchApps, type Way } from "./sound";

const KINDS: Record<string, string> = { bluetooth: "headphones", "built-in": "laptopcomputer", usb: "cable.connector", display: "display", airplay: "airplayaudio", aggregate: "square.stack.3d.up" };
const small = () => ({ fontSize: 12, lineHeight: 17, color: page().sub }) as const;

export function Desk(props: { settings: boolean }) {
  const settings = signal(props.settings);
  return <Whole><If when={settings()} else={<Mixer />}><Prefs back={() => settings.set(false)} /></If></Whole>;
}

function Mixer() {
  watchApps();
  keymap.bind("mod+shift+m", () => void perform(toggleMic), { when: "always", scope: "window" });
  const muted = () => current("in")?.muted === true;
  return (
    <View style={{ flex: 1 }}>
      <DeskBar clear title={say("声音中心", "Sound control")} note={current("out") ? say(`声音从“${current("out")!.name}”出来`, `Playing through ${current("out")!.name}`) : ""}>
        <If when={current("in")}><Act symbol={muted() ? "mic.slash.fill" : "mic.fill"} on={muted()} title={muted() ? say("打开麦克风", "Unmute microphone") : say("静音麦克风", "Mute microphone")} onPress={() => perform(toggleMic)} /></If>
      </DeskBar>
      <If when={loaded()} else={<Nothing symbol="slider.vertical.3" title={say("正在看有哪些设备…", "Looking for devices…")} />}>
        <Scroll style={{ flex: 1 }}>
          <View style={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: 24, gap: 20 }}>
            <Console />
            <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 20 }}>
              <Line way="out" title={say("从哪里放", "Outputs")} note={say("排在前面的一连上就换过去，拔掉就换回下一个", "Devices higher up take over when connected, and hand back when removed")} />
              <Line way="in" title={say("用哪个麦克风", "Microphones")} note={say("点锁，就一直用它，耳机连上也不换", "Lock one to keep using it, even when headphones connect")} />
            </View>
          </View>
        </Scroll>
      </If>
    </View>
  );
}

/** 一排推子。应用多了横着滚，总音量和麦克风一直在右边。 */
function Console() {
  return (
    <Sheet style={{ height: 348, borderRadius: 20, flexDirection: "row" }}>
      <View style={{ flex: 1 }}>
        <If when={apps().length} else={
          <Nothing symbol="music.note" title={tooOld() ? say("看不到各应用的声音", "Can’t see app sound") : say("没有应用在用声音", "No apps are using sound")} note={tooOld() ? say("要 macOS 14.2 或更新的系统。设备的音量照样能调", "Needs macOS 14.2 or later. Device volume still works") : say("放一首歌，它就会在这里多出一根推子", "Play something and it gets a fader here")} />
        }>
          <Scroll horizontal style={{ flex: 1 }}><View style={{ paddingHorizontal: 10, flexDirection: "row" }}><Each of={apps()} key={(a) => a.id}>{(app) => <Channel app={app()} />}</Each></View></Scroll>
          <Text style={{ paddingHorizontal: 20, paddingBottom: 12, ...small() }}>
            {Object.keys(adjusted()).length
              ? say("没调过的应用不碰。Atlas 退出，声音马上恢复原样", "Apps you haven’t adjusted are left alone. If Atlas quits, everything sounds as before")
              : !mac ? say("把某个应用调小，别的应用不受影响。要从别的设备放，到系统设置的“音量合成器”里选", "Turn one app down without touching the others. To play it through another device, use Volume mixer in system settings") : say("第一次调某个应用，系统会问要不要让 Atlas 听系统的声音。只用来改音量，不录下来", "The first time you adjust an app, macOS asks to let Atlas hear system audio. It’s only used to change the volume and nothing is recorded")}
          </Text>
        </If>
      </View>
      <View style={{ paddingHorizontal: 10, flexDirection: "row", borderLeftWidth: 1, borderColor: page().shore, backgroundColor: fade(accent(), 0.07) }}>
        <Main way="out" title={say("总音量", "Main")} />
        <Main way="in" title={say("麦克风", "Mic")} />
      </View>
    </Sheet>
  );
}

/** 一根推子连它上下的东西。 */
function Strip(props: { top: JSX.Element; name: string; fader: JSX.Element; value: JSX.Element; children?: JSX.Element }) {
  return (
    <View role="group" accessibilityLabel={props.name} style={{ width: 108, paddingTop: 16, paddingBottom: 12, paddingHorizontal: 6, gap: 6, alignItems: "center" }}>
      {props.top}
      <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: 600, textAlign: "center", numberOfLines: 1, color: page().text }}>{props.name}</Text>
      {props.fader}
      {props.value}
      {props.children}
    </View>
  );
}

const TALL = 142;
/** 竖着的推子，`value` 0 到 1。`middle` 是中间有一道，那里是原来的音量。 */
function Fader(props: { value: number; label: string; off?: boolean; middle?: boolean; onChange: (value: number) => void }) {
  return (
    <View style={{ height: TALL, width: 64, alignItems: "center", opacity: props.off ? 0.45 : 1 }}>
      <Each of={[0, 1, 2, 3, 4, 5, 6, 7, 8]}>
        {(n) => <View style={{ position: "absolute", top: 8 + (n() * (TALL - 17)) / 8, left: n() === 4 && props.middle ? 6 : 14, width: n() === 4 && props.middle ? 52 : 36, height: 1, backgroundColor: fade(page().text, n() === 4 && props.middle ? 0.45 : 0.13) }} />}
      </Each>
      <Slider
        axis="vertical"
        accessibilityLabel={props.label}
        min={0}
        max={100}
        step={1}
        value={Math.round(props.value * 100)}
        onChange={({ value }) => props.onChange((value as number) / 100)}
        style={{ height: TALL, width: 40 }}
        trackStyle={{ width: 40, height: TALL, paddingVertical: 8, alignItems: "center" }}
        indicatorStyle={{ width: 5, flex: 1, borderRadius: 3, backgroundColor: fade(page().text, 0.2) }}
        rangeStyle={{ backgroundColor: accent(), borderRadius: 3 }}
        thumbStyle={{ width: 36, height: 17, borderRadius: 5, backgroundColor: "#ffffff", borderWidth: 1, borderColor: "rgba(0,0,0,0.25)", boxShadow: "0 1px 4px rgba(0, 0, 0, 0.3)" }}
        renderThumb={() => <View style={{ flex: 1, justifyContent: "center", alignItems: "center" }}><View style={{ width: 22, height: 2, borderRadius: 1, backgroundColor: "#55555c" }} /></View>}
      />
    </View>
  );
}

function MuteButton(props: { on: boolean; label: string; symbol: [string, string]; disabled?: boolean; onPress: () => unknown }) {
  return (
    <View role="button" accessibilityLabel={props.label} accessibilityState={{ pressed: props.on }} disabled={props.disabled} disabledStyle={{ opacity: 0.4 }} onPress={() => void perform(props.onPress)} hoverStyle={{ opacity: 0.8 }} style={{ width: 44, height: 24, borderRadius: 7, alignItems: "center", justifyContent: "center", backgroundColor: props.on ? accent() : page().selected }}>
      <Symbol name={props.symbol[props.on ? 1 : 0]} size={12} color={props.on ? inkOn(accent()) : page().text} />
    </View>
  );
}

function Channel(props: { app: App }) {
  const id = () => props.app.id;
  const want = () => of(id());
  const place = () => outputs().find((d) => d.id === want().device);
  const pick = () => Menu.popup([
    { label: say("跟着系统", "System output"), checked: !want().device, onSelect: () => void perform(() => change(id(), { device: "" })) },
    ...outputs().map((d) => ({ label: d.name, checked: want().device === d.id, onSelect: () => void perform(() => change(id(), { device: d.id })) })),
  ]);
  return (
    <Strip
      name={props.app.name}
      top={
        <View style={{ opacity: props.app.playing ? 1 : 0.55 }}>
          <Image src={props.app.icon} style={{ width: 34, height: 34 }} accessibilityLabel="" />
          <If when={props.app.playing}><View accessible accessibilityLabel={say("正在出声", "Playing")} style={{ position: "absolute", right: -3, bottom: -1, width: 11, height: 11, borderRadius: 6, borderWidth: 2, borderColor: page().water, backgroundColor: accent() }} /></If>
        </View>
      }
      fader={<Fader middle={mac} off={want().muted} value={want().volume / MOST} label={say(`${props.app.name} 的音量`, `${props.app.name} volume`)} onChange={(v) => void perform(() => change(id(), { volume: v * MOST }))} />}
      value={<Text style={{ fontSize: 12, height: 16, fontVariant: ["tabular-nums"], color: page().sub }}>{want().muted ? say("静音", "Muted") : percent(want().volume)}</Text>}
    >
      <MuteButton on={want().muted} symbol={["speaker.wave.2.fill", "speaker.slash.fill"]} label={want().muted ? say(`打开 ${props.app.name} 的声音`, `Unmute ${props.app.name}`) : say(`静音 ${props.app.name}`, `Mute ${props.app.name}`)} onPress={() => change(id(), { muted: !want().muted })} />
      <If when={props.app.failed} else={<If when={mac}>
        <View role="button" accessibilityLabel={say(`${props.app.name} 从哪里放`, `${props.app.name} output`)} onPress={() => void pick()} hoverStyle={{ backgroundColor: page().selected }} style={{ maxWidth: 96, height: 22, paddingHorizontal: 7, gap: 4, borderRadius: 7, flexDirection: "row", alignItems: "center" }}>
          <Text style={{ flexShrink: 1, fontSize: 11, numberOfLines: 1, color: want().device ? accent() : page().sub }}>{want().device ? (place()?.name ?? say("没连着", "Not connected")) : say("跟着系统", "System")}</Text>
          <Symbol name="chevron.down" size={8} />
        </View></If>
      }>{(why) => <View role="button" accessibilityLabel={why()} onPress={() => toast(why(), true)} style={{ height: 22, flexDirection: "row", alignItems: "center", gap: 4 }}><Symbol name="exclamationmark.triangle.fill" size={11} color={accent()} /><Text style={{ fontSize: 11, color: page().text }}>{say("没调成", "Didn’t work")}</Text></View>}</If>
    </Strip>
  );
}

function Main(props: { way: Way; title: string }) {
  const now = () => current(props.way);
  const mic = () => props.way === "in";
  return (
    <Strip
      name={props.title}
      top={<View style={{ width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", backgroundColor: accent() }}><Symbol name={mic() ? "mic.fill" : "hifispeaker.fill"} size={15} color={inkOn(accent())} /></View>}
      fader={
        <If when={now()?.volume !== undefined} else={<View style={{ height: TALL, justifyContent: "center" }}><Text style={{ textAlign: "center", ...small() }}>{now() ? say("音量在\n设备上调", "Set it on\nthe device") : say("没有设备", "No device")}</Text></View>}>
          <Fader value={now()?.volume ?? 0} off={now()?.muted} label={props.title} onChange={(volume) => void perform(() => setDevice(props.way, now()!.id, { volume }))} />
        </If>
      }
      value={<Text style={{ fontSize: 12, height: 16, fontVariant: ["tabular-nums"], color: page().sub }}>{now()?.muted ? say("静音", "Muted") : now()?.volume === undefined ? "" : percent(now()!.volume!)}</Text>}
    >
      <MuteButton on={now()?.muted === true} disabled={!now()?.canMute} symbol={mic() ? ["mic.fill", "mic.slash.fill"] : ["speaker.wave.2.fill", "speaker.slash.fill"]} label={now()?.muted ? say(`${props.title}：取消静音`, `Unmute ${props.title}`) : say(`${props.title}：静音`, `Mute ${props.title}`)} onPress={() => setDevice(props.way, now()!.id, { mute: !now()!.muted })} />
      <Text style={{ height: 22, lineHeight: 22, maxWidth: 96, fontSize: 11, numberOfLines: 1, color: page().sub }}>{now()?.name ?? ""}</Text>
    </Strip>
  );
}

/** 一排设备，从先用到后用。 */
function Line(props: { way: Way; title: string; note: string }) {
  const all = () => devices(props.way);
  return (
    <View style={{ flex: 1, gap: 8 }}>
      <View style={{ paddingHorizontal: 4, gap: 2 }}>
        <Text role="header" style={{ fontSize: 14, fontWeight: 600, color: page().text }}>{props.title}</Text>
        <Text style={small()}>{props.note}</Text>
      </View>
      <Sheet style={{ paddingVertical: 4 }}>
        <Each of={all()} key={(d) => d.id}>{(d, n) => <Plug way={props.way} device={d()} first={n() === 0} />}</Each>
        <If when={!all().length}><Text style={{ padding: 16, ...small() }}>{say("没有接着设备", "Nothing connected")}</Text></If>
      </Sheet>
    </View>
  );
}
function Plug(props: { way: Way; device: Device; first: boolean }) {
  const d = () => props.device;
  const kept = () => props.way === "in" && lock() === d().id;
  const set = (what: Parameters<typeof setDevice>[2]) => void perform(() => setDevice(props.way, d().id, what));
  return (
    <View role="group" accessibilityLabel={d().name} style={{ minHeight: 50, paddingLeft: 12, paddingRight: 8, gap: 7, flexDirection: "row", alignItems: "center" }}>
      <View style={{ width: 30, height: 30, borderRadius: 9, alignItems: "center", justifyContent: "center", backgroundColor: d().now ? accent() : page().selected }}><Symbol name={KINDS[d().kind] ?? (props.way === "in" ? "mic" : "hifispeaker")} size={14} color={d().now ? inkOn(accent()) : page().text} /></View>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 13, numberOfLines: 1, color: page().text }}>{d().name}</Text>
        <Text style={{ fontSize: 11, numberOfLines: 1, color: page().sub }}>{[d().now ? say("正在用", "In use") : "", kept() ? say("一直用它", "Locked") : "", d().muted ? say("静音", "Muted") : "", d().volume === undefined ? say("音量在设备上调", "Volume is on the device") : ""].filter(Boolean).join(say("，", ", "))}</Text>
      </View>
      <If when={!d().now && d().volume !== undefined}><View style={{ width: 72 }}><Slide value={d().volume!} label={say(`${d().name} 的音量`, `${d().name} volume`)} onChange={(volume) => set({ volume })} /></View></If>
      <If when={!d().now && d().canMute}><Act bare on={d().muted} symbol={(props.way === "in" ? ["mic", "mic.slash.fill"] : ["speaker.wave.2", "speaker.slash.fill"])[d().muted ? 1 : 0]} title={d().muted ? say(`取消静音 ${d().name}`, `Unmute ${d().name}`) : say(`静音 ${d().name}`, `Mute ${d().name}`)} onPress={() => set({ mute: !d().muted })} /></If>
      <If when={!d().now}><Act title={say("用它", "Use")} onPress={() => set({ use: true })} /></If>
      <If when={props.way === "in"}><Act bare on={kept()} symbol={kept() ? "lock.fill" : "lock.open"} title={kept() ? say(`不再固定用 ${d().name}`, `Stop locking to ${d().name}`) : say(`一直用 ${d().name}，耳机连上也不换`, `Always use ${d().name}, even when headphones connect`)} onPress={() => perform(() => setLock(kept() ? "" : d().id))} /></If>
      <Act bare symbol="arrow.up" disabled={props.first} title={say(`${d().name} 往前排`, `Move ${d().name} up`)} onPress={() => perform(() => moveUp(props.way, d().id))} />
    </View>
  );
}

/** 设置：记着哪些应用的音量、快捷键、样子。 */
function Prefs(props: { back: () => void }) {
  keymap.bind("escape", props.back, { when: "always", scope: "window" });
  const kept = () => Object.entries(adjusted()).map(([id, want]) => ({ id, ...want }));
  const said = (want: Want) => [want.muted ? say("静音", "Muted") : percent(want.volume), want.device ? say(`从${outputs().find((d) => d.id === want.device)?.name ?? "另一台设备"}放`, `through ${outputs().find((d) => d.id === want.device)?.name ?? "another device"}`) : ""].filter(Boolean).join(say("，", ", "));
  return (
    <View style={{ flex: 1 }}>
      <TitleBar style={{ height: BAR, paddingLeft: 98, paddingRight: 16, gap: 10, alignItems: "center" }}>
        <Act bare symbol="chevron.left" title={say("回到调音台", "Back to the mixer")} onPress={props.back} />
        <Text role="header" style={{ flex: 1, fontSize: 17, fontWeight: 700, color: page().text }}>{say("声音中心的设置", "Sound control settings")}</Text>
        <Act title={say("权限和卸载", "Permissions and uninstall")} symbol="arrow.up.forward" onPress={openInAtlas} />
      </TitleBar>
      <Scroll style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 24, paddingTop: 8, paddingBottom: 28, gap: 24 }}>
          <Looks width={118} />
          <SettingGroup title={say("耳机断开时", "When headphones disconnect")}>
            <SettingRow title={say("外放的音量", "Speaker volume")} note={say("耳机没电、拔掉、走远了，声音会突然从喇叭出来。只在断开那一下压低，本来就更小的不动，之后你怎么调都听你的", "When headphones run out, unplug or go out of range, sound jumps to the speakers. It’s turned down once at that moment, never up, and after that it’s all yours")}>
              <Choices label={say("耳机断开时，外放的音量", "Speaker volume when headphones disconnect")} value={String(soft())} options={[{ value: "-1", title: say("不变", "Leave it") }, { value: "0.3", title: say("压到 30%", "Down to 30%") }, { value: "0.15", title: say("压到 15%", "Down to 15%") }, { value: "0", title: say("压到没声音", "Down to silent") }]} onChange={(to) => void perform(() => setSoft(Number(to)))} />
            </SettingRow>
          </SettingGroup>
          <SettingGroup title={say("记着的应用音量", "Remembered app volumes")}>
            <Each of={kept()} key={(one) => one.id}>
              {(one) => <SettingRow title={one().name ?? one().id} note={said(one())}><Act title={say("恢复原样", "Reset")} onPress={() => perform(() => change(one().id, { volume: 1, muted: false, device: "" }))} /></SettingRow>}
            </Each>
            <If when={kept().length} else={<Text style={{ paddingVertical: 13, fontSize: 13, color: page().sub }}>{say("还没调过哪个应用。调过的会记在这里，它下次打开还是那个音量", "Nothing adjusted yet. Apps you adjust are kept here and sound the same next time they open")}</Text>}>
              <View style={{ paddingVertical: 10, alignItems: "flex-start" }}><Act title={say("全部恢复原样", "Reset all")} symbol="arrow.counterclockwise" onPress={() => perform(resetAll)} /></View>
            </If>
          </SettingGroup>
          <SettingGroup title={say("快捷键", "Shortcuts")}><Shortcuts /></SettingGroup>
        </View>
      </Scroll>
    </View>
  );
}
