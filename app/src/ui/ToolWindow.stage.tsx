// 测试用的舞台：工具自己的窗口。
import { host, mount, signal, Storage, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import command from "../../assets/command.svg";
import { attach, receive, run } from "../runner";
import { type Shape, shapeOf } from "../shapes";
import { commands, setTools } from "../tools";
import { setUpToolWindow, toolWindow } from "./ToolWindow";

const log = signal<string[]>([]);
const add = (line: string) => log.update((all) => [...all, line]);
const nothing = () => {};

void Storage.getItem("shape").then((shape) =>
  setTools([{
    id: "clips", name: "剪贴板", category: "clipboard-text", enabled: true,
    commands: [{ id: "clips/list", title: "剪贴板历史", icon: command.url, keywords: [], mode: "view", window: "look" }],
    settings: [{ id: "look", type: "select", title: "样子", options: [], value: shape }],
  }]),
);
attach(
  {
    showTool(command) {
      const shape = shapeOf(command);
      if (shape) void toolWindow.show(command, shape as Shape);
      else add("在面板里打开");
    },
    openAi: () => {}, openCard: nothing, close: toolWindow.finish, back: toolWindow.finish, showing: toolWindow.showing, setQuery: toolWindow.setQuery, key: toolWindow.key,
    notify: nothing, progress: nothing, ask: nothing, refused: nothing, twice: () => {}, guide: nothing, grid: nothing, picked: () => {}, queue: nothing, assist: nothing,
  },
  (_, name, data) => add(name === "window" ? `窗口 ${JSON.stringify(data)}` : `${name} ${JSON.stringify(data)}`),
);
setUpToolWindow({ runCommand: (id) => add(`执行 ${id}`), openCard: (id) => add(`详情 ${id}`), openSettings: () => add("设置") });
host.on("tool", (event) => receive(event as unknown as Parameters<typeof receive>[0]));
host.on("hotkey", () => {
  if (!toolWindow.pressed("clips/list")) run("clips/list");
});
host.on("clear", () => log.set([]));

mount(() => (
  <Window id="main">
    <View><Text testID="log">{log().join("|")}</Text><Text testID="showing">{String(log().length && toolWindow.showing())}</Text></View>
  </Window>
));
