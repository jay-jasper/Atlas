// 把越权测试的工具装进真的 Atlas 引擎，跑完后把结果显示出来。只在 `nsh test --target macos` 里用。
import { Tools } from "atlas-native";
import { host, mount, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { attach, troubleOf, startAll } from "../runner";
import { refreshTools } from "../tools";

const none = () => {};
attach(new Proxy({ showing: () => null }, { get: (o, key) => (o as never)[key] ?? none }) as never);
host.on("install", () => {
  Tools.install("/private/tmp/atlas-escape-tool");
  refreshTools();
  void startAll();
});
mount(() => <Window id="main"><View><Text testID="results">{troubleOf("example.escape") ?? ""}</Text></View></Window>);
