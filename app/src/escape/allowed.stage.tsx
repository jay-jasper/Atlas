// 把能力测试的工具装进真的引擎，它写明要用的都答应，跑完把结果显示出来。只在 `nsh test --target macos` 里用。
import { Door, Tools } from "atlas-native";
import { host, mount, signal, Text, View } from "nsh";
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
// 像“连着做”那样叫它的能力
const able = signal("");
const asked = (id: string, input = {}) => Door.run("example.allowed", id, input as never).catch((error: unknown) => String(error));
host.on("abilities", async () => {
  await Door.setMore("example.allowed", [{ id: "more", title: { en: "More" }, describe: "More.", effect: "read" }] as never);
  able.set(JSON.stringify([await asked("hello"), await asked("more"), String(await asked("hello", { x: 1 })), String(await asked("gone"))]));
});
mount(() => <Window id="main"><View><Text testID="able">{able()}</Text><Text testID="results">{troubleOf("example.allowed") ?? ""}</Text></View></Window>);
