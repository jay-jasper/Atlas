// 点菜单栏图标打开的小窗：各个桌面，正在用的打勾，点了就切过去。
import { openCommand, page, say, Symbol } from "atlas-sdk";
import { Scroll, Text, View } from "nsh";
import { BarLine } from "../shared/BarLine";
import { detailOf, go, look, now, titleOf, trouble } from "./desks";

export function Glance() {
  void look();
  const symbol = (name: string) => <Symbol name={name} size={13} color={page().text} />;
  const before = () => now()?.spaces.find((one) => one.id === now()!.before);
  return (
    <View style={{ padding: 6 }}>
      <If when={now()} else={<Text style={{ padding: 14, fontSize: 13, lineHeight: 19, textAlign: "center", color: page().sub }}>{trouble() || say("正在读取…", "Loading…")}</Text>}>
        <Scroll style={{ maxHeight: 340 }}>
          <Each of={now()!.spaces} key={(one) => one.id}>
            {(one) => <BarLine title={titleOf(one())} note={detailOf(one())} icon={one().id === now()?.now ? symbol("checkmark") : undefined} onPress={() => go(one().id)} />}
          </Each>
        </Scroll>
        <View style={{ height: 1, marginVertical: 5, marginHorizontal: 10, backgroundColor: page().shore }} />
        <BarLine title={say("左侧桌面", "Desktop on the left")} icon={symbol("arrow.left")} onPress={() => go("left")} />
        <BarLine title={say("右侧桌面", "Desktop on the right")} icon={symbol("arrow.right")} onPress={() => go("right")} />
        <BarLine title={say("返回上一个桌面", "Go back to the last desktop")} note={before() ? titleOf(before()!) : ""} icon={symbol("arrow.uturn.backward")} onPress={() => go("back")} />
        <BarLine title={say("命名当前桌面…", "Name this desktop…")} icon={symbol("pencil")} onPress={() => openCommand("name")} />
      </If>
    </View>
  );
}
