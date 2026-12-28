import { ask, Button, colors, program, type Running, say, setChrome, toast, tool } from "atlas-sdk";
import { cleanup, effect, Scroll, signal, Text, View } from "nsh";
import { Check } from "../shared/Controls";
import { sizeText } from "../shared/units";

interface Rule {
  id: string;
  name: string;
  /** 删了会怎样。 */
  what: string;
  /** 只看不删。 */
  look: boolean;
  paths: string[];
  /** 有几处读不到。 */
  missed: number;
  size: number;
  /** 谁正在用。 */
  busy?: string;
}
function Show() {
  const rules = signal<Rule[]>([]);
  const done = signal(false);
  const picked = signal<Record<string, boolean>>({});
  const result = signal<string[]>([]);
  let helper: Running | undefined;
  let gone = false;
  const load = async () => {
    rules.set([]);
    done.set(false);
    const one = await program.start<{ rule?: Rule; done?: boolean }>("cleanup", ["look"], { message: (m) => (m.rule ? rules.set([...rules(), m.rule].sort((a, b) => Number(a.look) - Number(b.look) || b.size - a.size)) : done.set(true)), end: () => done.set(true) });
    if (gone) void one.stop();
    else helper = one;
  };
  void load();
  cleanup(() => { gone = true; void helper?.stop(); });
  const can = (r: Rule) => !r.look && !r.busy && r.size > 0;
  // 都是能自动重建的，默认全选；用户改过的听用户的
  const chosen = () => rules().filter((r) => can(r) && (picked()[r.id] ?? true));
  const total = () => chosen().reduce((sum, r) => sum + r.size, 0);
  const go = async () => {
    if ((await ask(say(`把 ${chosen().length} 类、${sizeText(total())} 移到废纸篓？清空废纸篓后才真的腾出空间`, `Move ${chosen().length} groups (${sizeText(total())}) to the Trash? Space is freed once you empty it`), [say("移到废纸篓", "Move to Trash"), say("取消", "Cancel")])) !== 0) return;
    const r = await program.json<{ freed: number; done: number; skipped: string[] }>("cleanup", ["clean", ...chosen().map((x) => x.id)], { seconds: 600 });
    result.set(r.skipped);
    toast(r.done ? say(`${sizeText(r.freed)} 进了废纸篓，清空后腾出空间`, `${sizeText(r.freed)} is in the Trash. Empty it to free the space`) : say("什么都没有移走", "Nothing was moved"), !r.done);
    await load();
  };
  effect(() => setChrome({
    search: false, title: say("空间清理", "Free up space"),
    status: done() ? say(`选了 ${sizeText(total())}`, `${sizeText(total())} selected`) : say("正在量", "Measuring"),
    actions: [...(done() && chosen().length ? [{ title: say("移到废纸篓", "Move to Trash"), shortcut: "mod+enter", run: go }] : []), { title: say("打开废纸篓", "Open Trash"), run: () => program.json("cleanup", ["trash"]) }],
  }));
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ padding: 16, gap: 4 }}>
        <Each of={result()}>{(line) => <Text style={{ fontSize: 13, color: colors().text }}>{line()}</Text>}</Each>
        <If when={done() && rules().length === 0}><Text style={{ fontSize: 13, color: colors().sub }}>{say("没有找到能清的", "Nothing to clean")}</Text></If>
        <Each of={rules()} key={(r) => r.id}>
          {(rule) => (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 7 }}>
              <View style={{ width: 18 }}>
                <If when={!rule().look}><Check disabled={!can(rule())} on={can(rule()) && (picked()[rule().id] ?? true)} label={rule().name} onChange={(on) => picked.set({ ...picked(), [rule().id]: on })} /></If>
              </View>
              <View style={{ flex: 1, gap: 1 }}>
                <Text style={{ fontSize: 13, color: colors().text }}>{rule().name}</Text>
                <Text style={{ fontSize: 12, lineHeight: 17, color: colors().sub }}>{rule().busy ? say(`${rule().busy} 开着，先关掉它`, `${rule().busy} is open. Close it first`) : rule().look ? say(`只告诉你有多大。${rule().what}`, `Shown for information only. ${rule().what}`) : rule().what}</Text>
              </View>
              <Text style={{ fontSize: 13, color: colors().text }}>{rule().missed && !rule().size ? say("读不到", "Unavailable") : sizeText(rule().size)}</Text>
              <Button title={say("看看", "Show")} onPress={() => void program.json("cleanup", ["reveal", rule().id])} />
            </View>
          )}
        </Each>
      </View>
    </Scroll>
  );
}
tool({ show: { view: () => <Show /> } });
