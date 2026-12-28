// 把每个官方工具装进真的引擎，打开它的每个界面，记下哪些出错。不给任何权限，所以不会动到系统。
import { Tools } from "atlas-native";
import { host, mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { attach, brokenReason, chromeOf, run, startAll, stopTool, troubleOf, unanswered } from "../runner";
import { commands, type KnownCommand, refreshTools, seen, toolOf } from "../tools";
import { ToolView } from "../ui/ToolView";

const none = () => {};
const showing = signal<KnownCommand | null>(null);
const said = signal<string[]>([]);
const report = signal("");
attach(new Proxy({
  showing: () => showing()?.id ?? null,
  showTool: (command: KnownCommand) => showing.set(command),
  close: () => showing.set(null), back: () => showing.set(null),
  notify: (text: string, failed?: boolean) => failed && said.update((all) => [...all, text]),
}, { get: (o, key) => (o as never)[key] ?? none }) as never);
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

host.on("load", ({ from, to }: { from: number; to: number }) => void (async () => {
  void startAll();
  const bad: string[] = [];
  const all = Tools.official()!;
  for (const folder of all.slice(from, to)) {
    let id = "";
    try {
      id = Tools.install(folder)!;
      refreshTools();
      if (toolOf(id)?.problem) bad.push(`${id} 清单：${toolOf(id)!.problem}`);
      const views = seen(toolOf(id)!).filter((c) => c.mode === "view");
      for (const command of views) {
        run(command.id, {});
        await wait(350);
        for (let n = 0; n < 60 && unanswered(id); n++) await wait(100); // 没启动起来的，5 秒后会判定没回应
        if (!commands().has(command.id)) bad.push(`${command.id} 没有`);
        if (brokenReason(id)) bad.push(`${command.id} 坏了：${brokenReason(id)}`);
        console.log(`界面 ${command.id} ${chromeOf(id).title ?? ""}`);
        showing.set(null);
      }
      if (troubleOf(id)) console.log(`说明 ${id} ${troubleOf(id)}`);
    } catch (error) {
      bad.push(`${id || folder} ${String(error)}`);
    }
    if (id) stopTool(id);
  }
  report.set(JSON.stringify({ count: all.length, bad, said: said() }));
})());
mount(() => (
  <Window id="main">
    <View style={{ width: 800, height: 500 }}>
      <Each of={showing() ? [showing()!] : []} key={(c) => c.id}>{(command) => <ToolView tool={command().tool.id} focus={false} />}</Each>
      <Text testID="report">{report()}</Text>
    </View>
  </Window>
));
