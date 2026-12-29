// 面板没开着时，工具要用权限，或者要用户选一个，就在这个小窗里问。
import { effect, Text, View } from "nsh";
import { Window, type WindowRef } from "nsh/desktop";
import { t } from "../text";
import { asks, choose, questions } from "../runner";
import { toolOf } from "../tools";
import { Act, Acts, BARE, Dialog } from "./Dialog";
import { installing } from "./Install";
import { opensAt } from "./place";
import { pageColors } from "../state";
import { Asking, AskAll } from "./Permissions";

const WIDE = 440;
let askWindow: WindowRef | undefined;

/** 安装窗口里正问着的，这里不再问一遍。 */
const waiting = () => questions().length > 0 || asks().some((ask) => !installing(ask.tool));

export function openAsk(): void {
  if (askWindow?.state() || !waiting()) return;
  askWindow = Window.open(() => <AskWindow />, {
    id: "ask", kind: "panel", title: t("ask.window"), ...BARE, defaultSize: { width: WIDE, height: 200 }, sizeToContent: "height",
    defaultPosition: opensAt({ width: WIDE, height: 200 }),
  });
  // 直接关掉小窗，等于没选
  askWindow.on("close", () => questions().forEach((question) => choose(question, null)));
}

function AskWindow() {
  effect(() => {
    if (!waiting()) askWindow?.close();
  });
  return (
    <Dialog width={WIDE} tint={toolOf(asks().find((ask) => !installing(ask.tool))?.tool ?? questions()[0]?.tool ?? "")}>
      <AskAll colors={pageColors()} except={installing} later={() => askWindow?.close()} />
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
            <If when={question().options.length > 2} else={<Acts><Each of={question().options} key="index">{(option, index) => <Act colors={pageColors()} title={option()} onPress={() => choose(question(), index())} />}</Each></Acts>}>
              <View style={{ gap: 8 }}><Each of={question().options} key="index">{(option, index) => <Act colors={pageColors()} title={option()} onPress={() => choose(question(), index())} />}</Each></View>
            </If>
          </View>
        )}
      </Each>
    </Dialog>
  );
}
