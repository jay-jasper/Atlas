// 把能力测试的工具装进真的引擎，它写明要用的都答应，跑完把结果显示出来。只在 `nsh test --target macos` 里用。
import { Tools } from "atlas-native";
import { host, mount, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { attach, startAll, troubleOf } from "../runner";
import { refreshTools, toolOf } from "../tools";

const none = () => {};
attach(new Proxy({ showing: () => null }, { get: (o, key) => (o as never)[key] ?? none }) as never);
host.on("install", () => {
  Tools.install("/private/tmp/atlas-allowed-tool");
  refreshTools();
  for (const { name } of toolOf("example.allowed")!.permissions ?? []) Tools.grant("example.allowed", name, true);
  refreshTools();
  void startAll();
});
mount(() => <Window id="main"><View><Text testID="results">{troubleOf("example.allowed") ?? ""}</Text></View></Window>);
