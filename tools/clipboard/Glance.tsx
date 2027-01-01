// 菜单栏的小窗：最近复制的几条，点了就粘贴；下面是暂停、跳过、排队。
import { fade, openWindow, page, say, Symbol } from "atlas-sdk";
import { resource, Text, View } from "nsh";
import { BarLine } from "../shared/BarLine";
import { ago, find, type Item, version } from "./history";
import { Icon, titleOf } from "./look";

const SHOWN = 5;
export function Glance(props: { paused: boolean; empty: string; paste: (item: Item) => unknown; pause: () => unknown; skip: () => unknown; queue: () => unknown }) {
  const found = resource(() => ({ version: version() }), () => find("", { kind: "all" }, true, SHOWN));
  const symbol = (name: string) => <Symbol name={name} size={13} color={page().text} />;
  return (
    <View style={{ padding: 6 }}>
      <If when={props.paused}>
        <Text role="status" style={{ marginBottom: 4, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 8, overflow: "hidden", fontSize: 12, color: page().text, backgroundColor: page().selected }}>{say("已暂停，新复制的内容不会记录", "Paused. New copies aren’t recorded")}</Text>
      </If>
      <If when={found()?.items.length} else={<If when={found()}><Text style={{ padding: 18, fontSize: 13, lineHeight: 19, textAlign: "center", color: page().sub }}>{props.empty}</Text></If>}>
        <Each of={found()?.items ?? []} key={(item) => item.id}>
          {(item) => <BarLine title={titleOf(item())} icon={<Icon item={item()} />} note={ago(item().at)} onPress={() => props.paste(item())} />}
        </Each>
      </If>
      <View style={{ height: 1, marginVertical: 5, marginHorizontal: 10, backgroundColor: fade(page().text, 0.1) }} />
      <BarLine title={props.paused ? say("继续记录", "Resume recording") : say("暂停记录", "Pause recording")} icon={symbol(props.paused ? "play" : "pause")} onPress={props.pause} />
      <If when={!props.paused}>
        <BarLine title={say("不记录下一次复制", "Ignore the next copy")} icon={symbol("forward")} onPress={props.skip} />
        <BarLine title={say("开始排队粘贴", "Start a paste queue")} icon={symbol("list.number")} onPress={props.queue} />
      </If>
      <BarLine title={say("打开剪贴板库", "Open clipboard library")} icon={symbol("macwindow")} onPress={() => openWindow("library")} />
    </View>
  );
}
