import { activity, AtlasError, Button, clipboard, colors, type Input, say, selection, setChrome, toast, tool } from "atlas-sdk";
import { effect, Scroll, signal, Text, View } from "nsh";
import { helper } from "../shared/helper";
import { saved } from "../shared/saved";

interface State { queue: { id: number; title: string; count: number }[]; at?: number; paused?: boolean; near?: { n: number; text: string }[] }
const SPEEDS = [0.9, 1, 1.25, 1.5, 1.75, 2, 2.5];
const speed = saved("speed", 1);
const state = signal<State>({ queue: [] });
const reader = helper<Partial<State> & { added?: number }>("speak", (m) => {
  if (m.added !== undefined && m.added > 0) toast(say(`排上了，前面还有 ${m.added} 篇`, `Queued behind ${m.added}`));
  if (!m.queue) return;
  state.set(m as State);
  const now = m.queue[0];
  if (now) activity.set({ id: "read", title: now.title, note: m.paused ? say("暂停了", "Paused") : say("正在朗读", "Reading"), progress: (m.at ?? 0) / now.count, command: "show" });
  else {
    activity.end("read");
    // 念完一分钟没有新的，程序就不用留着
    setTimeout(() => !state().queue.length && void reader.stop(), 60_000);
  }
});
const send = async (message: object) => reader.send({ speed: await speed.ready.then(() => speed()), ...message });

/** 选中的文字；没让读选中内容，就念剪贴板。 */
async function wanted(input: Input): Promise<string | undefined> {
  if (input.text?.trim()) return input.text;
  try {
    return (await selection.read()).text;
  } catch (error) {
    if (error instanceof AtlasError && error.code === "denied") return (await clipboard.current()) ?? undefined;
    throw error;
  }
}
async function read(how: "read" | "add", text: string | null | undefined, nothing: string): Promise<void> {
  if (!text?.trim()) return toast(nothing, true);
  await send({ [how]: text });
}
const none = () => say("先选中一段文字", "Select some text first");
const act = async (message: object) => (state().queue.length ? send(message) : toast(say("没有在朗读", "Nothing is being read"), true));
async function faster(step: number): Promise<void> {
  const at = SPEEDS.indexOf(speed());
  await speed.set(SPEEDS[Math.min(Math.max((at < 0 ? 1 : at) + step, 0), SPEEDS.length - 1)]!);
  if (state().queue.length) await send({});
}

function Show() {
  const going = () => state().queue.length > 0;
  effect(() => setChrome({
    search: false, title: say("朗读", "Read aloud"), status: say(`语速 ${speed()}×`, `Speed ${speed()}×`),
    actions: going() ? [
      { title: state().paused ? say("接着念", "Resume") : say("暂停", "Pause"), shortcut: "space", run: () => send({ toggle: true }) },
      { title: say("下一句", "Next sentence"), shortcut: "mod+right", run: () => send({ skip: 1 }) },
      { title: say("上一句", "Previous sentence"), shortcut: "mod+left", run: () => send({ skip: -1 }) },
      { title: say("下一篇", "Next in the queue"), shortcut: "mod+shift+right", run: () => send({ next: true }) },
      { title: say("快一点", "Faster"), shortcut: "mod+]", run: () => faster(1) },
      { title: say("慢一点", "Slower"), shortcut: "mod+[", run: () => faster(-1) },
      { title: say("停止", "Stop"), shortcut: "mod+backspace", run: () => send({ stop: true }) },
    ] : [{ title: say("朗读剪贴板", "Read the clipboard"), run: async () => read("read", await clipboard.current(), say("剪贴板里没有文字", "The clipboard has no text")) }],
  }));
  return (
    <If
      when={going()}
      else={
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 12 }}>
          <Text style={{ fontSize: 15, textAlign: "center", color: colors().sub }}>{say("在别的应用里选中文字，再运行“朗读选中的文字”。按 ⌥⌘L 能一篇接一篇排上", "Select text in any app, then run “Read the selection aloud”. Press ⌥⌘L to queue more")}</Text>
        </View>
      }
    >
      <Scroll style={{ flex: 1 }}>
        <View style={{ padding: 20, gap: 4 }}>
          <Each of={state().near ?? []} key={(line) => line.n}>
            {(line) => {
              const on = () => line().n === state().at;
              return (
                <View role="button" accessibilityLabel={line().text} accessibilityState={{ selected: on() }} onPress={() => void send({ jump: line().n })} style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: on() ? colors().selected : "transparent" }}>
                  <Text style={{ fontSize: 15, lineHeight: 23, color: on() ? colors().text : colors().sub }}>{line().text}</Text>
                </View>
              );
            }}
          </Each>
          <If when={state().queue.length > 1}>
            <Text style={{ fontSize: 13, fontWeight: 600, color: colors().text, paddingHorizontal: 10, paddingTop: 16, paddingBottom: 4 }}>{say("接下来", "Up next")}</Text>
          </If>
          <Each of={state().queue.slice(1)} key={(one) => one.id}>
            {(one) => (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 10 }}>
                <Text style={{ flex: 1, numberOfLines: 1, fontSize: 13, color: colors().text }}>{one().title}</Text>
                <Button title={say("不念了", "Remove")} onPress={() => void send({ remove: one().id })} />
              </View>
            )}
          </Each>
        </View>
      </Scroll>
    </If>
  );
}
tool({
  read: { run: async (input) => read("read", await wanted(input), none()) },
  add: { run: async (input) => read("add", await wanted(input), none()) },
  clip: { run: async () => read("read", await clipboard.current(), say("剪贴板里没有文字", "The clipboard has no text")) },
  pause: { run: () => act({ toggle: true }) },
  stop: { run: () => act({ stop: true }) },
  show: { view: () => <Show /> },
});
