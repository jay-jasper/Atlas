import { activity, Button, colors, program, type Running, say, setChrome, setting, toast, tool, widget } from "atlas-sdk";
import { resource, Scroll, signal, Text, View } from "nsh";

let helper: Running | undefined;
const since = signal<number | null>(null);
const join = (all: string[]) => all.join(say("，", ", "));
function show(): void {
  widget.set({ rows: since() ? [{ id: "stop", title: say("正在演示", "Presenting"), note: say("点一下结束", "Click to end") }] : [], empty: say("没有在演示", "Not presenting") });
  if (since()) activity.set({ id: "present", title: say("演示模式", "Presenting"), since: since()!, command: "toggle" });
  else activity.end("present");
}
async function start(): Promise<void> {
  helper = await program.start<{ done?: string[]; failed?: string[]; ended?: string[] }>("present", ["stay"], {
    message(m) {
      if (m.ended) return toast(m.ended.length ? join(m.ended) : say("演示结束，都恢复原样了", "Presentation over. Everything is back as it was"), m.ended.length > 0);
      toast([join(m.done ?? []), join(m.failed ?? [])].filter(Boolean).join(say("。", ". ")), (m.failed ?? []).length > 0);
    },
    end() {
      helper = undefined;
      since.set(null);
      show();
    },
    keep: true,
  });
  since.set(Date.now());
  await helper.send({ on: true, awake: setting("awake") ?? true, icons: setting("icons") ?? true, focus: setting("focus") ?? false });
  show();
}
const toggle = async () => (helper ? void (await helper.send({ on: false })) : start());
function Setup() {
  const round = signal(0);
  const have = resource(async () => (round(), program.json<{ on: boolean; off: boolean }>("present", ["focus"], { seconds: 20 })));
  setChrome({ search: false, title: say("演示时自动开勿扰", "Turn on Focus while presenting") });
  const line = { fontSize: 14, lineHeight: 21, color: colors().text } as const;
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ padding: 20, gap: 12 }}>
        <Text style={line}>{say("macOS 不让应用直接开关勿扰，要借“快捷指令”来做。设一次就行。", "macOS doesn’t let apps switch Focus directly, so this goes through Shortcuts. You only set it up once.")}</Text>
        <Text style={line}>{say("1. 新建一个快捷指令，加上“设定专注模式”，选“打开勿扰模式”，名字写 Atlas 勿扰开", "1. Create a shortcut with “Set Focus”, choose Turn Do Not Disturb On, and name it Atlas Focus On")}</Text>
        <Text style={line}>{say("2. 再新建一个，选“关闭勿扰模式”，名字写 Atlas 勿扰关", "2. Create another that turns it Off, and name it Atlas Focus Off")}</Text>
        <Text style={{ ...line, color: colors().sub }}>{have() ? `${have()!.on ? say("“开”找到了", "“On” found") : say("“开”还没找到", "“On” not found yet")}${say("，", ", ")}${have()!.off ? say("“关”找到了", "“Off” found") : say("“关”还没找到", "“Off” not found yet")}` : ""}</Text>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Button title={say("打开快捷指令", "Open Shortcuts")} onPress={() => void program.json("present", ["shortcuts"])} />
          <Button title={say("再查一次", "Check again")} onPress={() => round.update((n) => n + 1)} />
        </View>
      </View>
    </Scroll>
  );
}
widget.onPick(toggle);
tool({ toggle: { run: toggle }, setup: { view: () => <Setup /> } }, () => {
  show();
  // 上次没来得及还原的
  void program.json<string[]>("present", ["recover"], { seconds: 20 });
});
