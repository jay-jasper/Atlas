import { activity, Button, colors, openCommand, program, type Running, say, setChrome, setProblem, setting, toast, tool, widget } from "atlas-sdk";
import { cleanup, effect, Image, signal, Text, View } from "nsh";
import { Slide } from "../shared/Controls";
import { clock } from "../shared/units";
import { card, type Now, restingSince, stays } from "./song";

const now = signal<Now | null>(null);
const tick = signal(Date.now());
const playing = () => (now()?.rate ?? 0) > 0;
const position = () => {
  const n = now();
  if (!n || n.at == null) return 0;
  const at = n.at + (playing() && n.when ? Math.max(0, tick() / 1000 - n.when) * n.rate! : 0);
  return n.length ? Math.min(at, n.length) : at;
};
let helper: Promise<Running> | undefined;
const connect = () =>
  (helper ??= program.start<{ now?: Now; problem?: string }>("nowplaying", ["stay"], {
    message(m) {
      if (m.now) { now.set(m.now.none ? m.now : { ...m.now, cover: m.now.cover ?? now()?.cover, thumb: m.now.thumb ?? now()?.thumb }); show(); }
      if (m.problem) toast(m.problem, true);
    },
    end({ err }) { helper = undefined; if (err.trim()) setProblem(err.trim()); },
    keep: true,
  }));
/** 系统里的编号：2 是播放或暂停，4 下一首，5 上一首。 */
const send = async (message: object) => (await connect()).send(message);
const press = (n: number) => () => send({ send: n });
function show(): void {
  const n = now();
  widget.set({ rows: n?.title ? [{ id: "toggle", title: n.title, note: [n.artist, playing() ? "" : say("暂停了", "Paused")].filter(Boolean).join("  "), image: n.cover || n.from?.icon || undefined }, { id: "next", title: say("下一首", "Next track") }] : [], empty: say("没有在播放", "Nothing playing") });
}
/** 刘海岛里的那一条。用户打开了才说，没变就不重复说。 */
let resting: number | null = 0;
let told = "";
let hide: ReturnType<typeof setTimeout> | undefined;
function tellIsland(): void {
  const n = now();
  const wanted = setting<boolean>("island") === true;
  clearTimeout(hide);
  resting = restingSince(n, resting, Date.now());
  const left = stays(resting, Date.now());
  const next = wanted && n?.title && left > 0 ? card(n) : null;
  const text = next ? JSON.stringify(next) : "";
  if (text !== told) next ? activity.set(next) : activity.end("song");
  told = text;
  if (next && left < Infinity) hide = setTimeout(tellIsland, left);
}
activity.onButton((_, button) => void press(button === "next" ? 4 : button === "previous" ? 5 : 2)());
function Show() {
  void connect();
  const timer = setInterval(() => tick.set(Date.now()), 500);
  cleanup(() => clearInterval(timer));
  effect(() => setChrome({
    search: false, title: say("正在播放", "Now playing"),
    actions: now()?.title ? [
      { title: playing() ? say("暂停", "Pause") : say("播放", "Play"), shortcut: "mod+enter", run: press(2) },
      { title: say("下一首", "Next track"), shortcut: "mod+right", run: press(4) },
      { title: say("上一首", "Previous track"), shortcut: "mod+left", run: press(5) },
      ...(now()!.app ? [{ title: say("打开播放它的应用", "Open the app playing it"), shortcut: "mod+o", run: () => send({ open: now()!.app }) }] : []),
    ] : [],
  }));
  const small = { fontSize: 13, lineHeight: 20, color: colors().sub } as const;
  return (
    <View style={{ flex: 1, padding: 28, justifyContent: "center" }}>
      <If when={now()?.title} else={<Text style={{ ...small, textAlign: "center" }}>{say("没有在播放。放一首歌或一个视频，这里就会出现", "Nothing is playing. Start a song or video and it shows up here")}</Text>}>
        <View style={{ flexDirection: "row", gap: 24, alignItems: "center" }}>
          <If when={now()!.cover || now()!.from?.icon}>{(src) => <Image src={src()} accessibilityLabel={say("封面", "Cover")} style={{ width: 160, height: 160, borderRadius: 12 }} />}</If>
          <View style={{ flex: 1, gap: 12 }}>
            <View style={{ gap: 2 }}>
              <Text style={{ fontSize: 20, fontWeight: 600, color: colors().text, numberOfLines: 2 }}>{now()!.title!}</Text>
              <Text style={{ ...small, numberOfLines: 1 }}>{[now()!.artist, now()!.album].filter(Boolean).join("  ")}</Text>
              <Text style={small}>{say(`来自 ${now()!.from?.name ?? say("没说是谁的应用", "an unnamed app")}`, `From ${now()!.from?.name ?? "an unnamed app"}`)}</Text>
            </View>
            <If when={now()!.length}>
              <View style={{ gap: 4 }}>
                <Slide value={position() / now()!.length!} label={say("进度", "Position")} onChange={(v) => { const at = v * now()!.length!; now.set({ ...now()!, at, when: Date.now() / 1000 }); seek(at); }} />
                <View style={{ flexDirection: "row", justifyContent: "space-between" }}><Text style={small}>{clock(position())}</Text><Text style={small}>{clock(now()!.length!)}</Text></View>
              </View>
            </If>
            <View style={{ flexDirection: "row", gap: 10 }}>
              <Button title={say("上一首", "Previous")} onPress={() => void press(5)()} />
              <Button title={playing() ? say("暂停", "Pause") : say("播放", "Play")} onPress={() => void press(2)()} />
              <Button title={say("下一首", "Next")} onPress={() => void press(4)()} />
            </View>
          </View>
        </View>
      </If>
    </View>
  );
}
let later: ReturnType<typeof setTimeout> | undefined;
/** 拖的时候只在停下来时发一次。 */
function seek(at: number): void {
  clearTimeout(later);
  later = setTimeout(() => void send({ seek: at }), 200);
}
widget.onPick((id) => (id === "next" ? press(4)() : id === "toggle" ? press(2)() : openCommand("show")));
tool({ show: { view: () => <Show /> }, toggle: { run: press(2) }, next: { run: press(4) }, previous: { run: press(5) } }, () => { void connect(); effect(tellIsland); });
