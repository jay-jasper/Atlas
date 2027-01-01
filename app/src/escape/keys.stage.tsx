// 测试用的舞台：真引擎里的主界面，看系统快捷键。
import { mount, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { openMain } from "../ui/Main";

mount(() => <Window id="main"><View><Text onPress={() => openMain()}>打开</Text></View></Window>);
