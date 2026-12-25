// 面板没开着时，工具要用权限，或者要用户选一个，就在这个小窗里问。
import { effect, Text, View } from "nsh";
import { Window, type WindowRef } from "nsh/desktop";
import { t } from "nsh/i18n";
import { asks, choose, questions } from "../runner";
import { toolOf } from "../tools";
import { Button, Buttons, Dark, systemDark } from "./parts";
import { windowColors } from "../state";
import { AskAll } from "./Permissions";

let askWindow: WindowRef | undefined;

export function openAsk(): void {
  if (askWindow?.state()) return;
  askWindow = Window.open(() => <AskWindow />, {
    id: "ask", kind: "panel", title: t("ask.window"), defaultSize: { width: 460, height: 200 }, sizeToContent: "height",
    defaultPosition: "center",
  });
  // 直接关掉小窗，等于没选
  askWindow.on("close", () => questions().forEach((question) => choose(question, null)));
}

function AskWindow() {
  effect(() => {
    if (asks().length === 0 && questions().length === 0) askWindow?.close();
  });
  return (
    <Dark.Provider value={systemDark}>
    <View style={{ width: 460, backgroundColor: windowColors().panel }}>
      <AskAll colors={windowColors()} />
      <Each of={questions()} key={(q) => `${q.tool} ${q.id}`}>
        {(question) => (
          <View role="group" style={{ padding: 20, gap: 12 }}>
            <Text style={{ fontSize: 13, color: windowColors().sub }}>{toolOf(question().tool)?.name ?? ""}</Text>
            <Text style={{ fontSize: 15, fontWeight: 600, color: windowColors().text }}>{question().text}</Text>
            <Buttons>
              <Each of={question().options} key="index">
                {(option, index) => <Button colors={windowColors()} title={option()} onPress={() => choose(question(), index())} />}
              </Each>
            </Buttons>
          </View>
        )}
      </Each>
    </View>
    </Dark.Provider>
  );
}
