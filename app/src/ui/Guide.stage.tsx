// 测试用的舞台：授权引导。
import { mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { refreshTools } from "../tools";
import { Guide } from "./AccessibilityGuide";

const closed = signal(false);
refreshTools();
mount(() => (
  <Window id="main">
    <View><If when={!closed()} else={<Text>关了</Text>}><Guide close={() => closed.set(true)} follow={() => {}} /></If></View>
  </Window>
));
