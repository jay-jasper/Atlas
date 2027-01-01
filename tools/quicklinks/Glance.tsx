// 点菜单栏图标打开的小窗：常用的链接，点了就打开，要填字的先问。
import { openCommand, page, say, Symbol } from "atlas-sdk";
import { resource, Text, View } from "nsh";
import { BarLine } from "../shared/BarLine";
import { asksFirst, symbolOf } from "./bar";
import type { Link } from "./links";

const MOST = 10;
export function Glance(props: { ready: () => Promise<unknown>; links: Link[]; open: (link: Link) => unknown }) {
  const ready = resource(() => props.ready().then(() => true));
  const symbol = (name: string) => <Symbol name={name} size={13} color={page().text} />;
  const note = (text: string) => <Text style={{ padding: 14, fontSize: 13, lineHeight: 19, textAlign: "center", color: page().sub }}>{text}</Text>;
  return (
    <View style={{ padding: 6 }}>
      <If when={ready.error()}>{(error) => note((error() as Error).message)}</If>
      <If when={ready()}>
        <If when={props.links.length} else={note(say("还没有快捷链接", "No quick links yet"))}>
          <Each of={props.links.slice(0, MOST)} key={(link) => link.id}>
            {(link) => <BarLine title={link().name} note={asksFirst(link()) ? say("需要输入", "Asks for text") : ""} icon={symbol(symbolOf(link()))} onPress={() => props.open(link())} />}
          </Each>
        </If>
      </If>
      <View style={{ height: 1, marginVertical: 5, marginHorizontal: 10, backgroundColor: page().shore }} />
      <If when={props.links.length > MOST}><BarLine title={say(`查看全部 ${props.links.length} 个`, `Show all ${props.links.length}`)} icon={symbol("list.bullet")} onPress={() => openCommand("all")} /></If>
      <BarLine title={say("新建快捷链接", "New quick link")} icon={symbol("plus")} onPress={() => openCommand("new")} />
    </View>
  );
}
