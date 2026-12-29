// 面板没开着时，工具要用权限，或者要用户选一个，就在这个小窗里问。
import { effect, Text, View } from "nsh";
import { Window, type WindowRef } from "nsh/desktop";
import { t } from "../text";
import { asks, choose, questions } from "../runner";
import { toolOf } from "../tools";
import { Act, BARE, Dialog } from "./Dialog";
import { pageColors } from "../state";
import { Asking, AskAll } from "./Permissions";

let askWindow: WindowRef | undefined;

export function openAsk(): void {
  if (askWindow?.state()) return;
  askWindow = Window.open(() => <AskWindow />, {
    id: "ask", kind: "panel", title: t("ask.window"), ...BARE, defaultSize: { width: 460, height: 200 }, sizeToContent: "height",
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
    <Dialog width={460}>
      <AskAll colors={pageColors()} />
      <Each of={questions()} key={(q) => `${q.tool} ${q.id}`}>
        {(question) => (
          <View role="group" style={{ padding: 22, gap: 18 }}>
            <View style={{ flexDirection: "row", gap: 16 }}>
              <Asking tool={toolOf(question().tool)} colors={pageColors()} />
              <View style={{ flex: 1, gap: 5 }}>
                <Text style={{ fontSize: 13, color: pageColors().sub }}>{toolOf(question().tool)?.name ?? ""}</Text>
                <Text role="header" style={{ fontSize: 15, lineHeight: 21, fontWeight: 700, color: pageColors().text }}>{question().text}</Text>
              </View>
            </View>
            {/* 选项多的竖着排，字才放得下 */}
            <View style={{ flexDirection: question().options.length > 2 ? "column" : "row", gap: 8 }}>
              <Each of={question().options} key="index">
                {(option, index) => <View style={question().options.length > 2 ? { flexDirection: "row" } : { flex: 1, flexDirection: "row" }}><Act colors={pageColors()} title={option()} onPress={() => choose(question(), index())} /></View>}
              </Each>
            </View>
          </View>
        )}
      </Each>
    </Dialog>
  );
}
