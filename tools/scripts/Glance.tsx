// 点菜单栏图标打开的小窗：常用的脚本，点了就运行；上面是写在图标旁的那个。
import { Act, openCommand, page, perform, say, Symbol } from "atlas-sdk";
import { resource, Text, View } from "nsh";
import { BarLine } from "../shared/BarLine";
import type { Beside } from "./bar";

interface Line { id: string; title: string; package: string }
const MOST = 10;
export function Glance<T extends Line>(props: { load: () => Promise<unknown>; scripts: T[]; beside: Beside | null; running: string; run: (one: T) => unknown; again: () => unknown; stop: () => unknown }) {
  const ready = resource(() => props.load().then(() => true));
  const symbol = (name: string) => <Symbol name={name} size={13} color={page().text} />;
  const note = (text: string) => <Text style={{ padding: 14, fontSize: 13, lineHeight: 19, textAlign: "center", color: page().sub }}>{text}</Text>;
  const head = (title: string, text: string, act: { title: string; symbol: string; run: () => unknown }) => (
    <View style={{ minHeight: 40, paddingLeft: 10, paddingRight: 4, gap: 8, flexDirection: "row", alignItems: "center" }}>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 13, fontWeight: 600, numberOfLines: 1, color: page().text }}>{title}</Text>
        <If when={text}><Text style={{ fontSize: 12, lineHeight: 17, numberOfLines: 2, color: page().sub }}>{text}</Text></If>
      </View>
      <Act bare symbol={act.symbol} title={act.title} onPress={() => perform(act.run)} />
    </View>
  );
  return (
    <View style={{ padding: 6 }}>
      <If when={props.running} else={<If when={props.beside}>{(one) => head(one().title, one().failed ?? one().text, { title: say("重新运行", "Run again"), symbol: "arrow.clockwise", run: props.again })}</If>}>
        {(title) => head(title(), say("正在运行", "Running"), { title: say("停止", "Stop"), symbol: "stop.fill", run: props.stop })}
      </If>
      <If when={ready.error()}>{(error) => note((error() as Error).message)}</If>
      <If when={ready()}>
        <If when={props.scripts.length} else={note(say("还没有脚本", "No scripts yet"))}>
          <Each of={props.scripts.slice(0, MOST)} key={(one) => one.id}>
            {(one) => <BarLine title={one().title} note={one().package} icon={symbol("terminal")} onPress={() => props.run(one())} />}
          </Each>
        </If>
      </If>
      <View style={{ height: 1, marginVertical: 5, marginHorizontal: 10, backgroundColor: page().shore }} />
      <If when={props.scripts.length > MOST}><BarLine title={say(`查看全部 ${props.scripts.length} 个`, `Show all ${props.scripts.length}`)} icon={symbol("list.bullet")} onPress={() => openCommand("list")} /></If>
      <BarLine title={say("新建脚本", "New script")} icon={symbol("plus")} onPress={() => openCommand("new")} />
    </View>
  );
}
