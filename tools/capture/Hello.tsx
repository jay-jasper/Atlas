// 第一次用：先说清楚为什么要录屏权限，用户点了，系统才来问。给完就框一张试试。
import { accent, Act, BAR, Desk, fade, page, perform, program, say, Symbol } from "atlas-sdk";
import { cleanup, signal, Text, View } from "nsh";
import { TitleBar } from "nsh/base";
import { windows } from "nsh/desktop";

const LOOK_MS = 1500;

export function Hello(props: { start: () => unknown }) {
  const allowed = signal(false);
  const asked = signal(false);
  // 系统不会告诉我们开了没有，窗口开着时隔一会儿看一眼
  let looking = false;
  const look = async () => {
    if (looking || allowed()) return;
    looking = true;
    await program.json<boolean>("capture", ["access"]).then((yes) => allowed.set(yes), (error: unknown) => console.warn(String(error)));
    looking = false;
  };
  const timer = setInterval(() => void look(), LOOK_MS);
  cleanup(() => clearInterval(timer));
  const allow = () => perform(async () => {
    asked.set(true);
    allowed.set(await program.json<boolean>("capture", ["ask"]));
  });
  const start = () => {
    windows().find((one) => one.id === "desk-hello")?.close();
    void perform(props.start);
  };
  return (
    <Desk>
      <View style={{ flex: 1, flexDirection: "row" }}>
        <View style={{ width: 300, alignItems: "center", justifyContent: "center", backgroundColor: fade(accent(), 0.12) }}><Picture /></View>
        <View style={{ flex: 1 }}>
          <TitleBar style={{ height: BAR }} />
          <View style={{ flex: 1, paddingHorizontal: 34, paddingBottom: 28, gap: 18 }}>
            <Text role="header" style={{ fontSize: 22, fontWeight: 700, color: page().text }}>{allowed() ? say("好了，框一张试试", "All set. Try one") : say("先让 Atlas 看见屏幕", "Let Atlas see the screen")}</Text>
            <If when={!allowed()} else={
              <View style={{ flex: 1, gap: 14 }}>
                <Line symbol="rectangle.dashed" text={say("拖一块，或者点一个窗口", "Drag an area, or click a window")} />
                <Line symbol="doc.on.doc" text={say("按 C 复制，按 S 保存", "Press C to copy, S to save")} />
                <Line symbol="hand.draw" text={say("角上会留一张小图，能直接拖进聊天窗口", "A small card stays in the corner. Drag it straight into a chat")} />
              </View>
            }>
              <View style={{ flex: 1, gap: 14 }}>
                <Line symbol="rectangle.dashed" text={say("截图前要先把屏幕定住，你才能慢慢框。macOS 把这叫“录屏”权限", "The screen is frozen first so you can take your time selecting. macOS calls this screen recording")} />
                <Line symbol="camera" text={say("只在你按下截图的那一刻拍，平时不看", "It looks only when you start a capture, never in between")} />
                <Line symbol="lock" text={say("图留在这台 Mac 上。只有你按上传，才会发出去", "Images stay on this Mac. Nothing is sent unless you press Upload")} />
                <If when={asked()}><Text style={{ fontSize: 12, lineHeight: 18, color: page().sub }}>{say("在“录屏与系统录音”里打开 Atlas，再回到这里。系统要重新打开 Atlas 的话，照做就行", "Turn on Atlas under Screen & System Audio Recording, then come back. If macOS asks to reopen Atlas, let it")}</Text></If>
              </View>
            </If>
            <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
              <If when={allowed()} else={<Act strong title={asked() ? say("打开系统设置", "Open System Settings") : say("允许录屏", "Allow screen recording")} onPress={allow} />}>
                <Act strong title={say("框一张", "Capture an area")} onPress={start} />
              </If>
            </View>
          </View>
        </View>
      </View>
    </Desk>
  );
}

const Line = (props: { symbol: string; text: string }) => (
  <View style={{ flexDirection: "row", gap: 12 }}>
    <View style={{ width: 22, height: 20, alignItems: "center", justifyContent: "center" }}><Symbol name={props.symbol} size={15} color={accent()} /></View>
    <Text style={{ flex: 1, fontSize: 13, lineHeight: 20, color: page().text }}>{props.text}</Text>
  </View>
);

/** 一块屏幕，框住了其中一处，角上留着小图。 */
function Picture() {
  const bar = (width: number) => <View style={{ width, height: 6, borderRadius: 3, backgroundColor: fade(page().text, 0.16) }} />;
  return (
    <View style={{ width: 236, height: 156, borderRadius: 12, backgroundColor: page().water, boxShadow: `0 0 0 5px ${fade(page().text, 0.8)}, 0 16px 36px rgba(0, 0, 0, 0.18)` }}>
      <View style={{ padding: 20, gap: 10 }}>{bar(120)}{bar(170)}{bar(90)}</View>
      <View style={{ position: "absolute", left: 40, top: 30, width: 116, height: 70, borderWidth: 2, borderStyle: "dashed", borderColor: accent(), backgroundColor: fade(accent(), 0.12) }} />
      <View style={{ position: "absolute", right: 10, bottom: 10, width: 58, height: 36, borderRadius: 6, backgroundColor: accent(), boxShadow: "0 4px 10px rgba(0, 0, 0, 0.25)" }} />
    </View>
  );
}
