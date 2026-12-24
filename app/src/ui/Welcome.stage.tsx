// 测试用的舞台：首次启动。
import { mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { attach } from "../runner";
import { colors } from "../state";
import { loadWelcome, nextStep, welcoming } from "../welcome";
import { Welcome } from "./Welcome";

const log = signal<string[]>([]);
const add = (line: string) => log.update((all) => [...all, line]);
const nothing = () => {};
attach(
  { showTool: nothing, openCard: nothing, close: nothing, back: nothing, showing: () => null, setQuery: nothing, key: nothing, notify: nothing, ask: nothing, guide: nothing, queue: nothing, grid: nothing, assist: nothing, refused: nothing, progress: nothing },
  (tool, name) => add(`${tool}<${name}`),
);
void loadWelcome();

mount(() => (
  <Window id="main">
    <View style={{ backgroundColor: colors().water }}>
      <If when={welcoming()} else={<Text>走完了</Text>}><Welcome close={() => add("关闭")} /></If>
      <Text testID="log">{log().join("|")}</Text>
      <View role="button" accessibilityLabel="按了快捷键" onPress={nextStep} style={{ height: 20 }} />
    </View>
  </Window>
));
