import { Choices, colors, openCommand, program, type Running, say, setChrome, setProblem, tool, widget } from "atlas-sdk";
import { Image, Scroll, signal, Text, View } from "nsh";
import { Check, Slide } from "../shared/Controls";
import { saved } from "../shared/saved";

interface App { id: string; name: string; icon: string; playing: boolean; failed?: string }
interface Want { volume: number; muted: boolean; device: string }
const PLAIN: Want = { volume: 1, muted: false, device: "" };
/** 只记调过的；调回原样就删掉，那个应用完全不碰。 */
const wants = saved<Record<string, Want>>("wants", {});
const apps = signal<App[]>([]);
const devices = signal<{ id: string; name: string }[]>([]);
let helper: Promise<Running> | undefined;
const connect = () =>
  (helper ??= wants.ready.then(() => program.start<{ apps: App[]; devices: { id: string; name: string }[] }>("appvolume", ["stay"], {
    message(m) { apps.set(m.apps); devices.set(m.devices); show(); },
    end({ err }) { helper = undefined; if (err.trim()) setProblem(err.trim()); },
    keep: true,
  }))).then(async (h) => { await h.send({ wants: wants() }); return h; });
let started: Promise<Running> | undefined;
const send = async (message: object) => (await (started ??= connect())).send(message);
const of = (id: string) => wants()[id] ?? PLAIN;
async function change(id: string, next: Partial<Want>): Promise<void> {
  const one = { ...of(id), ...next };
  // 拉到中间附近就当成原来的音量
  if (Math.abs(one.volume - 1) < 0.03) one.volume = 1;
  const { [id]: _, ...rest } = wants();
  await wants.set(one.volume === 1 && !one.muted && !one.device ? rest : { ...rest, [id]: one });
  await send({ wants: wants() });
  show();
}
function show(): void {
  const rows = apps().filter((a) => a.playing || wants()[a.id]);
  widget.set({ rows: rows.slice(0, 5).map((a) => ({ id: a.id, title: a.name, image: a.icon || undefined, note: of(a.id).muted ? say("静音", "Muted") : `${Math.round(of(a.id).volume * 100)}%` })), empty: say("没有应用在出声", "No apps are playing") });
}
function Show() {
  void send({ look: true });
  setChrome({ search: false, title: say("应用音量", "App volume"), actions: [{ title: say("全部恢复原样", "Reset all"), shortcut: "mod+r", run: async () => { await wants.set({}); await send({ wants: {} }); show(); } }] });
  const list = () => [...apps()].sort((a, b) => Number(b.playing) - Number(a.playing));
  const small = { fontSize: 12, lineHeight: 18, color: colors().sub } as const;
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ padding: 20, gap: 18 }}>
        <Text style={small}>{say("没调过的应用不碰。Atlas 退出，声音马上恢复原样", "Apps you haven’t adjusted are left alone. If Atlas quits, everything sounds as before")}</Text>
        <Each of={list()} key={(a) => a.id}>
          {(a) => (
            <View style={{ gap: 4 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                <Image src={a().icon} style={{ width: 24, height: 24 }} accessibilityLabel="" />
                <Text style={{ width: 130, fontSize: 14, color: colors().text, numberOfLines: 1 }}>{a().name}</Text>
                <View style={{ flex: 1 }}><Slide value={of(a().id).volume / 2} label={say(`${a().name} 的音量`, `${a().name} volume`)} onChange={(v) => void change(a().id, { volume: v * 2 })} /></View>
                <Text style={{ width: 44, fontSize: 13, textAlign: "right", color: colors().sub }}>{`${Math.round(of(a().id).volume * 100)}%`}</Text>
                <Check on={of(a().id).muted} label={say("静音", "Mute")} onChange={(muted) => void change(a().id, { muted })} />
                <Choices label={say(`${a().name} 从哪里放`, `${a().name} output`)} value={of(a().id).device} options={[{ value: "", title: say("跟着系统", "System output") }, ...devices().map((d) => ({ value: d.id, title: d.name }))]} onChange={(device) => void change(a().id, { device })} />
              </View>
              <If when={a().failed}>{(why) => <Text style={small}>{why()}</Text>}</If>
            </View>
          )}
        </Each>
        <If when={!list().length}><Text style={small}>{say("没有应用在用声音。放一首歌，它就会出现", "No apps are using sound. Play something and it appears here")}</Text></If>
      </View>
    </Scroll>
  );
}
widget.onPick((id) => (id ? change(id, { muted: !of(id).muted }) : openCommand("show")));
tool({ show: { view: () => <Show /> } }, () => void send({ look: true }));
