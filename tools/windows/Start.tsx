// 第一次打开工作台：先让一个窗口真的动一下，再说快捷键、拖到边缘、从 Rectangle 搬过来。每样都能跳过。
import { accent, Act, BAR, commands, fade, page, perform, type Rect, say, windows } from "atlas-sdk";
import { type JSX, resource, Scroll, signal, Text, View } from "nsh";
import { TitleBar } from "nsh/base";
import { parseKeys, showKeys } from "../shared/keys";
import { FRAMES, type Saved } from "./moves";
import type { Around } from "./Studio";

export interface StartProps {
  look: () => Promise<Around | null>;
  place: (saved: Saved, screen: number) => Promise<void>;
  /** 把刚才那个窗口放回原位。 */
  back: () => Promise<unknown>;
  rectangle: () => Promise<unknown>;
}

export function Start(props: StartProps & { done: () => void }) {
  const again = signal(0);
  const around = resource(() => `${again()}`, () => props.look().catch(() => null));
  const behind = () => around()?.behind;
  const moved = signal(false);
  const screen = () => around()?.screens[behind()?.screen ?? around()!.screen] ?? { frame: [0, 0, 1440, 900] as Rect, area: [0, 25, 1440, 875] as Rect };
  const go = (id: string) => perform(async () => {
    await props.place({ id, title: "", frame: FRAMES[id]! }, behind()!.screen);
    moved.set(true);
    again.set(again() + 1);
  });
  const back = () => perform(async () => {
    await props.back();
    moved.set(false);
    again.set(again() + 1);
  });
  const size = signal({ width: 500, height: 360 });
  const scale = () => Math.max(0.01, Math.min(size().width / screen().frame[2], size().height / screen().frame[3]));
  const at = ([x, y, w, h]: Rect) => ({ position: "absolute" as const, left: (x - screen().frame[0]) * scale(), top: (y - screen().frame[1]) * scale(), width: w * scale(), height: h * scale() });
  const keys = resource(async () => {
    const all = await commands.hotkeys().catch(() => []);
    return ["left", "right", "fill"].map((id) => all.find((one) => one.id === id)).filter((one) => one?.keys && !one.problem).map((one) => ({ title: one!.title, keys: one!.keys }));
  });
  const system = resource(() => windows.status().then((s) => s.systemSnap, () => false));
  const pretty = (keys: string) => {
    const combo = parseKeys(keys);
    return combo ? showKeys(combo) : keys;
  };
  return (
    <View style={{ flex: 1 }}>
      <TitleBar style={{ height: BAR, paddingRight: 14, alignItems: "center", justifyContent: "flex-end" }}><Act title={say("跳过", "Skip")} onPress={props.done} /></TitleBar>
      <View style={{ flex: 1, flexDirection: "row" }}>
        <View style={{ flex: 1, paddingLeft: 40, paddingRight: 20, paddingTop: 8, paddingBottom: 32, gap: 22 }}>
          <Text role="header" style={{ fontSize: 24, fontWeight: 700, color: page().text }}>{moved() ? say("动了，就是这样", "That’s all there is to it") : say("先动一个窗口试试", "Try moving a window")}</Text>
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }} onLayout={({ bounds }) => size.set({ width: bounds.size.width - 12, height: bounds.size.height - 12 })}>
            <View style={{ width: screen().frame[2] * scale(), height: screen().frame[3] * scale(), borderRadius: 12, overflow: "hidden", backgroundColor: page().shore, boxShadow: `0 0 0 6px ${fade(page().text, 0.8)}, 0 18px 40px rgba(0, 0, 0, 0.2)` }}>
              <View style={{ height: (screen().area[1] - screen().frame[1]) * scale(), backgroundColor: fade(page().text, 0.1) }} />
              <If when={behind()}>
                {(one) => (
                  <View testID="shown" style={{ transitionProperty: "all", transitionDuration: 260, transitionTimingFunction: "ease-out", ...at(one().bounds), alignItems: "center", justifyContent: "center", borderRadius: 8, borderWidth: 2, borderColor: accent(), backgroundColor: page().water }}>
                    <Text style={{ paddingHorizontal: 10, fontSize: 14, fontWeight: 600, numberOfLines: 1, color: page().text }}>{one().name}</Text>
                  </View>
                )}
              </If>
            </View>
          </View>
          <If when={behind()} else={
            <View style={{ minHeight: 60, gap: 10, flexDirection: "row", alignItems: "center" }}>
              <Text style={{ flex: 1, fontSize: 13, lineHeight: 19, color: page().sub }}>{around.loading() ? "" : around() ? say("后面没有别的窗口。打开一个应用，再回来点“再看看”", "There’s no other window behind this one. Open an app, then come back and look again") : say("Atlas 要先能控制窗口：到“系统设置 › 隐私与安全性 › 辅助功能”里打开 Atlas，再回来点“再看看”", "Atlas needs permission to move windows. Turn it on in System Settings › Privacy & Security › Accessibility, then look again")}</Text>
              <Act title={say("再看看", "Look again")} onPress={() => again.set(again() + 1)} />
            </View>
          }>
            {(one) => (
              <View style={{ minHeight: 60, gap: 8 }}>
                <Text style={{ fontSize: 13, numberOfLines: 1, color: page().sub }}>{say(`会动的是这个窗口后面的“${one().name}”`, `This moves ${one().name}, right behind this window`)}</Text>
                <View style={{ gap: 8, flexDirection: "row" }}>
                  <Act strong={!moved()} title={say("放到左半屏", "Left half")} onPress={() => go("left")} />
                  <Act title={say("放到右半屏", "Right half")} onPress={() => go("right")} />
                  <If when={moved()}><Act title={say("放回去", "Put it back")} onPress={back} /></If>
                </View>
              </View>
            )}
          </If>
        </View>
        <View style={{ width: 384 }}>
          <Scroll style={{ flex: 1 }}>
            <View style={{ paddingLeft: 12, paddingRight: 32, paddingTop: 12, paddingBottom: 32, gap: 28 }}>
              <Part title={say("平时用快捷键", "Use shortcuts from then on")} note={keys()?.length ? say("现在就能按，动的是最前面的窗口，也就是这一个", "Press one now. It moves the frontmost window, which is this one") : say("还没有设快捷键。在“手感和设置”里录", "No shortcuts yet. Record them under Feel and settings")}>
                <Each of={keys() ?? []} key={(one) => one.title}>
                  {(one) => (
                    <View style={{ height: 30, flexDirection: "row", alignItems: "center" }}>
                      <Text style={{ width: 84, fontSize: 16, fontWeight: 600, letterSpacing: 1.5, color: accent() }}>{say(pretty(one().keys), pretty(one().keys))}</Text>
                      <Text style={{ flex: 1, fontSize: 13, color: page().text }}>{one().title}</Text>
                    </View>
                  )}
                </Each>
              </Part>
              <Part title={say("或者拖到屏幕边", "Or drag to a screen edge")} note={system() ? say("macOS 自己的贴靠现在开着，所以由它来摆。想用 Atlas 的，在系统设置“窗口”里关掉两个“拖移窗口…来平铺/填充”的开关", "macOS tiling is on, so it places windows. To use Atlas instead, turn off the two “Drag windows to…” switches under “Windows” in System Settings") : say("抓住标题栏，碰到边上松手：左右是半屏，上面是铺满，四角是四分之一", "Drag a title bar to an edge and let go: sides for halves, top to fill, corners for quarters")}>
                <If when={system()}><View style={{ flexDirection: "row" }}><Act title={say("打开系统设置", "Open System Settings")} onPress={() => perform(() => windows.openTiling())} /></View></If>
              </Part>
              <Part title={say("以前用 Rectangle？", "Coming from Rectangle?")} note={say("在 Rectangle 的设置里导出一个文件，快捷键和间距都能搬过来", "Export a file from Rectangle’s settings to bring over your shortcuts and gap")}>
                <View style={{ flexDirection: "row" }}><Act title={say("选文件", "Choose a file")} onPress={() => perform(props.rectangle)} /></View>
              </Part>
              <View style={{ flexDirection: "row" }}><Act strong={moved()} title={say("开始用", "Start using it")} onPress={props.done} /></View>
            </View>
          </Scroll>
        </View>
      </View>
    </View>
  );
}

function Part(props: { title: string; note: string; children?: JSX.Element }) {
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ fontSize: 15, fontWeight: 600, color: page().text }}>{props.title}</Text>
      <Text style={{ fontSize: 13, lineHeight: 19, color: page().sub }}>{props.note}</Text>
      {props.children}
    </View>
  );
}
