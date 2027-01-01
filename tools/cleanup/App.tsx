import { ask, Button, colors, openCommand, say, setChrome, toast, tool } from "atlas-sdk";
import { cleanup, effect, Scroll, signal, Text, View } from "nsh";
import { Check } from "../shared/Controls";
import { sizeText } from "../shared/units";
import { inside } from "./data";
import { Room } from "./Desk";
import { allRules, busy, can, chosen, clean, cleanedPart, isPicked, looker, openTrash, pick, ready, reveal, setOnly, stopClean, total, trouble } from "./store";

/** 面板里快速清一下；要细看去大窗口。 */
function Show() {
  const result = signal<string[]>([]);
  looker.enter();
  cleanup(looker.leave);
  setOnly(null);
  looker.start();
  const rules = () => [...allRules()].sort((a, b) => Number(a.look) - Number(b.look));
  const go = async () => {
    if ((await ask(say(`将 ${chosen().length} 类缓存（${sizeText(total())}）移到废纸篓？清空废纸篓后才会释放空间。`, `Move ${chosen().length} ${chosen().length === 1 ? "group" : "groups"} of caches (${sizeText(total())}) to the Trash? Space is freed once you empty it.`), [say("移到废纸篓", "Move to Trash"), say("取消", "Cancel")])) !== 0) return;
    const r = await clean();
    result.set(r.skipped);
    toast(r.done ? say(`${sizeText(r.freed)} 已移到废纸篓，清空后释放空间`, `${sizeText(r.freed)} is in the Trash. Empty it to free the space`) : say("未移动任何项目", "Nothing was moved"), !r.done);
  };
  effect(() => setChrome({
    search: false, title: say("快速清理缓存", "Quick cache cleanup"),
    status: busy() ? say(`正在移到废纸篓，${Math.floor(100 * cleanedPart())}%`, `Moving to the Trash, ${Math.floor(100 * cleanedPart())}%`) : ready() ? say(`已选择 ${sizeText(total())}`, `${sizeText(total())} selected`) : say("正在计算", "Measuring"),
    actions: [
      ...(busy() ? [{ title: say("停止", "Stop"), run: stopClean }] : ready() && chosen().length ? [{ title: say("移到废纸篓", "Move to Trash"), shortcut: "mod+enter", run: go }] : []),
      { title: inside(), run: () => openCommand("desk", { id: "data" }) },
      { title: say("打开废纸篓", "Open Trash"), run: openTrash },
    ],
  }));
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ padding: 16, gap: 4 }}>
        <Each of={result()}>{(line) => <Text style={{ fontSize: 13, color: colors().text }}>{line()}</Text>}</Each>
        <If when={ready() && rules().length === 0}><Text style={{ fontSize: 13, color: colors().sub }}>{trouble() || say("没有可清理的缓存", "No caches to clear")}</Text></If>
        <Each of={rules()} key={(r) => r.id}>
          {(rule) => (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 7 }}>
              <View style={{ width: 18 }}>
                <If when={!rule().look}><Check disabled={!can(rule())} on={isPicked(rule())} label={rule().name} onChange={(on) => pick(rule().id, on)} /></If>
              </View>
              <View style={{ flex: 1, gap: 1 }}>
                <Text style={{ fontSize: 13, color: colors().text }}>{rule().name}</Text>
                <Text style={{ fontSize: 12, lineHeight: 17, color: colors().sub }}>{rule().busy ? say(`${rule().busy} 正在运行，请先退出`, `${rule().busy} is open. Quit it first`) : rule().look ? say(`仅显示大小。${rule().what}`, `Shown for information only. ${rule().what}`) : rule().what}</Text>
              </View>
              <Text style={{ fontSize: 13, color: colors().text }}>{rule().missed && !rule().size ? say("无法读取", "Unavailable") : sizeText(rule().size)}</Text>
              <Button title={say("查看", "Show")} onPress={() => void reveal(rule().id)} />
            </View>
          )}
        </Each>
      </View>
    </Scroll>
  );
}

tool({
  desk: { window: { title: () => say("空间清理", "Free up space"), width: 940, height: 680, minWidth: 760, minHeight: 480, view: (input) => <Room at={input.id} /> } },
  data: { run: () => openCommand("desk", { id: "data" }) },
  grown: { run: () => openCommand("desk", { id: "grown" }) },
  show: { view: () => <Show /> },
});
