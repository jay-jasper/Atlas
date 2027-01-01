// 点菜单栏图标打开的小窗：最近几条，点了就在浏览器里打开。
import { Act, menuBar, openCommand, page, say, Symbol } from "atlas-sdk";
import { Text, View } from "nsh";
import { BarLine } from "../shared/BarLine";
import { words } from "./bar";
import type { Row, Why } from "./source";

const MOST = 8;
const SYMBOLS: Record<Why, string> = { review: "eye", failed: "exclamationmark.triangle", mention: "person" };
export function Glance(props: { rows: Row[]; accounts: number; loading: boolean; wrong: string[]; refresh: () => unknown; open: (row: Row) => unknown }) {
  const title = () => (!props.accounts ? say("还没有账号", "No accounts yet") : props.rows.length ? say(`${props.rows.length} 条需要处理`, props.rows.length === 1 ? "1 needs you" : `${props.rows.length} need you`) : props.loading ? say("正在检查", "Checking") : props.wrong.length ? say("未能检查", "Couldn’t check") : say("没有需要处理的", "Nothing needs you"));
  const go = (command: string) => { menuBar.close(); return openCommand(command); };
  return (
    <View style={{ padding: 6 }}>
      <View style={{ minHeight: 36, paddingLeft: 10, paddingRight: 4, gap: 8, flexDirection: "row", alignItems: "center" }}>
        <Text role="header" style={{ flex: 1, fontSize: 13, fontWeight: 600, numberOfLines: 1, color: page().text }}>{title()}</Text>
        <If when={props.accounts} else={<Act strong title={say("添加账号", "Add account")} onPress={() => go("account")} />}>
          <Act bare symbol="arrow.clockwise" title={say("立即检查", "Check now")} onPress={props.refresh} />
        </If>
      </View>
      <Each of={props.wrong} key="index">{(why) => <Text role="alert" style={{ paddingHorizontal: 10, paddingBottom: 6, fontSize: 12, lineHeight: 17, color: page().sub }}>{why()}</Text>}</Each>
      <Each of={props.rows.slice(0, MOST)} key={(row) => row.id}>
        {(row) => <BarLine title={row().title} note={words(row().why)} icon={<Symbol name={SYMBOLS[row().why]} size={13} color={page().text} />} onPress={() => props.open(row())} />}
      </Each>
      <If when={props.rows.length > MOST}>
        <BarLine title={say(`查看全部 ${props.rows.length} 条`, `Show all ${props.rows.length}`)} icon={<Symbol name="list.bullet" size={13} color={page().text} />} onPress={() => openCommand("list")} />
      </If>
    </View>
  );
}
