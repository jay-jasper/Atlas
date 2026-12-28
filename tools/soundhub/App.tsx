import { Button, colors, openCommand, program, type Running, say, setChrome, toast, tool, widget } from "atlas-sdk";
import { Scroll, signal, Text, View } from "nsh";
import { Check, Slide } from "../shared/Controls";
import { saved } from "../shared/saved";

interface Device {
  id: string;
  name: string;
  kind: string;
  now: boolean;
  muted: boolean;
  canMute: boolean;
  /** 0 到 1；调不了就没有。 */
  volume?: number;
}
type Way = "out" | "in";
const devices = signal<Record<Way, Device[]> | null>(null);
/** 设备的先后，和一直用哪个麦克风。名字记着，没连着也能显示。 */
const options = saved<{ order: Record<Way, string[]>; lock: string; names: Record<string, string> }>("options", { order: { out: [], in: [] }, lock: "", names: {} });
let helper: Promise<Running> | undefined;
const connect = () =>
  (helper ??= options.ready.then(() => program.start<{ devices?: Record<Way, Device[]>; mic?: boolean; some?: boolean; lock?: string }>("soundhub", ["stay"], {
    message(m) {
      if (m.devices) { devices.set(m.devices); show(); }
      if (m.lock) void options.set({ ...options(), lock: m.lock });
      if (m.mic !== undefined) toast(m.mic ? (m.some ? say("麦克风静音了，有的设备不让关", "Microphone muted. Some devices don’t allow it") : say("麦克风静音了", "Microphone muted")) : say("麦克风打开了", "Microphone on"));
    },
    end: () => { helper = undefined; },
    keep: true,
  }))).then(async (h) => { await h.send({ order: options().order, lock: options().lock }); return h; });
let started: Promise<Running> | undefined;
const send = async (message: object) => (await (started ??= connect())).send(message);
function show(): void {
  const d = devices();
  if (!d) return;
  const [out, mic] = [d.out.find((o) => o.now), d.in.find((o) => o.now)];
  widget.set({ rows: [...(out ? [{ id: "show", title: out.name, note: out.muted ? say("静音", "Muted") : out.volume === undefined ? "" : `${Math.round(out.volume * 100)}%` }] : []), ...(mic ? [{ id: "mic", title: mic.name, note: mic.muted ? say("麦克风静音了", "Mic muted") : say("麦克风开着", "Mic on") }] : [])], empty: say("没有声音设备", "No sound devices") });
}
function Show() {
  void send({});
  setChrome({ search: false, title: say("声音", "Sound"), actions: [{ title: say("静音或打开麦克风", "Mute or unmute the microphone"), shortcut: "mod+shift+m", run: () => send({ mic: true }) }] });
  const list = (way: Way): Device[] => {
    const all = devices()?.[way] ?? [];
    const order = options().order[way];
    const place = (d: Device) => (order.includes(d.id) ? order.indexOf(d.id) : 999);
    return [...all].sort((a, b) => place(a) - place(b));
  };
  const up = async (way: Way, id: string) => {
    const now = list(way).map((d) => d.id);
    // 没连着的也留在顺序里
    const full = [...options().order[way].filter((x) => !now.includes(x) && options().names[x])];
    const at = now.indexOf(id);
    now.splice(at, 1);
    now.splice(at - 1, 0, id);
    const names = { ...options().names, ...Object.fromEntries((devices()?.[way] ?? []).map((d) => [d.id, d.name])) };
    await options.set({ ...options(), names, order: { ...options().order, [way]: [...now, ...full] } });
    await send({ order: options().order });
  };
  const small = { fontSize: 12, lineHeight: 18, color: colors().sub } as const;
  const part = (way: Way, title: string, note: string) => (
    <View style={{ gap: 12 }}>
      <View style={{ gap: 2 }}><Text style={{ fontSize: 15, fontWeight: 600, color: colors().text }}>{title}</Text><Text style={small}>{note}</Text></View>
      <Each of={list(way)} key={(d) => d.id}>
        {(d, n) => (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <View style={{ flex: 1 }}><Text style={{ fontSize: 14, color: colors().text, numberOfLines: 1 }}>{d().name}</Text><If when={d().now}><Text style={small}>{say("正在用", "In use")}</Text></If></View>
            <View style={{ width: 180 }}><If when={d().volume !== undefined} else={<Text style={small}>{say("音量在设备上调", "Volume is set on the device")}</Text>}><Slide value={d().volume!} label={say(`${d().name} 的音量`, `${d().name} volume`)} onChange={(volume) => void send({ way, id: d().id, volume })} /></If></View>
            <If when={d().canMute}><Check on={d().muted} label={say("静音", "Mute")} onChange={(mute) => void send({ way, id: d().id, mute })} /></If>
            <If when={!d().now}><Button title={say("用它", "Use")} onPress={() => void send({ way, id: d().id, use: true })} /></If>
            <If when={n() > 0}><Button title={say("往前排", "Move up")} onPress={() => void up(way, d().id)} /></If>
          </View>
        )}
      </Each>
    </View>
  );
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ padding: 20, gap: 26 }}>
        {part("out", say("播放", "Output"), say("排在前面的一连上就换过去，拔掉就换回下一个", "Devices higher up take over when connected, and hand back when removed"))}
        {part("in", say("麦克风", "Input"), "")}
        <Check on={options().lock !== ""} label={say("一直用现在这个麦克风，耳机连上也不换", "Always use the current microphone, even when headphones connect")} onChange={(on) => { const lock = on ? devices()?.in.find((d) => d.now)?.id ?? "" : ""; void options.set({ ...options(), lock }).then(() => send({ lock })); }} />
      </View>
    </Scroll>
  );
}
widget.onPick((id) => (id === "mic" ? send({ mic: true }) : openCommand("show")));
tool({ show: { view: () => <Show /> }, mic: { run: () => send({ mic: true }) } }, () => void send({}));
