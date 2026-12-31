import { activity, AtlasError, Button, clipboard, colors, type Input, say, selection, setChrome, toast, tool } from "atlas-sdk";
import { effect, Scroll, Text, View } from "nsh";
import { saved } from "../shared/saved";
import { add, jump, near, next, nothing, onTrouble, place, reading, remove, resting, setSpeed, skip, stop, toggle } from "./reader";

const SPEEDS = [0.9, 1, 1.25, 1.5, 1.75, 2, 2.5];
const speed = saved("speed", 1);
onTrouble((error) => toast(error.message, true));
effect(() => {
  const now = reading()[0];
  if (now) activity.set({ id: "read", title: now.title, note: resting() ? say("暂停了", "Paused") : say("正在朗读", "Reading"), progress: place() / now.lines.length, command: "show" });
  else activity.end("read");
});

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
async function read(how: "read" | "add", text: string | null | undefined, empty: string): Promise<void> {
  if (!text?.trim()) return toast(empty, true);
  setSpeed(await speed.ready.then(() => speed()));
  const before = await add(text, how === "read");
  if (before === null) toast(nothing(), true);
  else if (before) toast(say(`排上了，前面还有 ${before} 篇`, `Queued behind ${before}`));
}
const none = () => say("先选中一段文字", "Select some text first");
const act = (run: () => void) => (reading().length ? run() : toast(say("没有在朗读", "Nothing is being read"), true));
async function faster(step: number): Promise<void> {
  const at = SPEEDS.indexOf(speed());
  await speed.set(SPEEDS[Math.min(Math.max((at < 0 ? 1 : at) + step, 0), SPEEDS.length - 1)]!);
  setSpeed(speed());
}

function Show() {
  const going = () => reading().length > 0;
  effect(() => setChrome({
    search: false, title: say("朗读", "Read aloud"), status: say(`语速 ${speed()}×`, `Speed ${speed()}×`),
    actions: going() ? [
      { title: resting() ? say("接着念", "Resume") : say("暂停", "Pause"), shortcut: "space", run: toggle },
      { title: say("下一句", "Next sentence"), shortcut: "mod+right", run: () => skip(1) },
      { title: say("上一句", "Previous sentence"), shortcut: "mod+left", run: () => skip(-1) },
      { title: say("下一篇", "Next in the queue"), shortcut: "mod+shift+right", run: next },
      { title: say("快一点", "Faster"), shortcut: "mod+]", run: () => faster(1) },
      { title: say("慢一点", "Slower"), shortcut: "mod+[", run: () => faster(-1) },
      { title: say("停止", "Stop"), shortcut: "mod+backspace", run: stop },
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
          <Each of={near()} key={(line) => line.n}>
            {(line) => {
              const on = () => line().n === place();
              return (
                <View role="button" accessibilityLabel={line().text} accessibilityState={{ selected: on() }} onPress={() => jump(line().n)} style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: on() ? colors().selected : "transparent" }}>
                  <Text style={{ fontSize: 15, lineHeight: 23, color: on() ? colors().text : colors().sub }}>{line().text}</Text>
                </View>
              );
            }}
          </Each>
          <If when={reading().length > 1}>
            <Text style={{ fontSize: 13, fontWeight: 600, color: colors().text, paddingHorizontal: 10, paddingTop: 16, paddingBottom: 4 }}>{say("接下来", "Up next")}</Text>
          </If>
          <Each of={reading().slice(1)} key={(one) => one.id}>
            {(one) => (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 10 }}>
                <Text style={{ flex: 1, numberOfLines: 1, fontSize: 13, color: colors().text }}>{one().title}</Text>
                <Button title={say("不念了", "Remove")} onPress={() => remove(one().id)} />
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
  pause: { run: () => act(toggle) },
  stop: { run: () => act(stop) },
  show: { view: () => <Show /> },
});
