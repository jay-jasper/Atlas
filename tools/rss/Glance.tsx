// 点菜单栏图标打开的小窗：最新的几篇未读，点了就看正文。
import { Act, menuBar, openCommand, page, say, Symbol } from "atlas-sdk";
import { Text, View } from "nsh";
import { BarLine } from "../shared/BarLine";
import { failedText, type Unread, unreadText } from "./bar";

export interface Line { id: string; title: string; source: string }
export function Glance(props: { lines: Line[]; now: Unread | null; loading: boolean; refresh: () => unknown }) {
  const symbol = (name: string) => <Symbol name={name} size={13} color={page().text} />;
  const go = (command: string) => { menuBar.close(); return openCommand(command); };
  return (
    <If when={props.now}>
      {(now) => (
        <View style={{ padding: 6 }}>
          <View style={{ minHeight: 36, paddingLeft: 10, paddingRight: 4, gap: 8, flexDirection: "row", alignItems: "center" }}>
            <Text role="header" style={{ flex: 1, fontSize: 13, fontWeight: 600, numberOfLines: 1, color: page().text }}>{!now().feeds ? say("还没有订阅", "No feeds yet") : props.loading ? say("正在更新", "Updating") : unreadText(now().count)}</Text>
            <If when={now().feeds} else={<Act strong title={say("添加订阅", "Add a feed")} onPress={() => go("feeds")} />}>
              <Act bare symbol="arrow.clockwise" title={say("立即更新", "Refresh now")} onPress={props.refresh} />
            </If>
          </View>
          <If when={now().failed && !props.loading}><Text role="alert" style={{ paddingHorizontal: 10, paddingBottom: 6, fontSize: 12, lineHeight: 17, color: page().sub }}>{failedText(now().failed)}</Text></If>
          <Each of={props.lines} key={(one) => one.id}>
            {(one) => <BarLine title={one().title} note={one().source} icon={symbol("doc")} onPress={() => openCommand("read", { id: one().id })} />}
          </Each>
          <If when={now().count > props.lines.length}><BarLine title={say("查看全部未读", "Show all unread")} icon={symbol("list.bullet")} onPress={() => openCommand("list")} /></If>
        </View>
      )}
    </If>
  );
}
