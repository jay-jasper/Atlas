// 测试用的舞台：新手教程，一个窗口。
import { mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { attach } from "../runner";
import { goTo, isNew, learn, nextStep, welcoming } from "../welcome";
import { Welcome } from "./Welcome";

const log = signal<string[]>([]);
const add = (line: string) => log.update((all) => [...all, line]);
const nothing = () => {};
attach(
  { showTool: nothing, openAi: () => {}, openCard: nothing, close: nothing, back: nothing, showing: () => null, setQuery: nothing, key: nothing, notify: nothing, ask: nothing, twice: () => {}, guide: nothing, picked: () => {}, queue: nothing, grid: nothing, assist: nothing, refused: nothing, progress: nothing },
  (tool, name) => add(`${tool}<${name}`),
);
void isNew().then((first) => first && goTo("hello"));

mount(() => (
  <Window id="main">
    <View>
      <If when={welcoming()} else={<Text>走完了</Text>}><Welcome close={() => { add("关闭"); goTo("over"); }} /></If>
      <Text testID="log">{log().join("|")}</Text>
      <View role="button" accessibilityLabel="按了快捷键" onPress={nextStep} style={{ height: 20 }} />
      <View role="button" accessibilityLabel="打开搜索框" onPress={() => learn("open")} style={{ height: 20 }} />
    </View>
  </Window>
));
