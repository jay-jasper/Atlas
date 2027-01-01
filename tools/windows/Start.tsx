// 第一次打开大窗口：先让一个窗口真的动一下，再说快捷键、拖到边缘、从 Rectangle 搬过来。每样都能跳过。
import { accent, Act, BAR, fade, page, perform, type Rect, say, windows } from "atlas-sdk";
import { cleanup, effect, type JSX, resource, Scroll, signal, Text, View } from "nsh";
import { TitleBar } from "nsh/base";
import { keyOf, refreshKeys, shownKey } from "./keys";
import { FRAMES, type Saved } from "./moves";
import { Allow } from "./parts";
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
  // 允许了马上接着走，不用用户再点
  effect(() => {
    if (around() !== null) return;
    const timer = setInterval(() => void windows.status().then((now) => { if (now.allowed !== "none") again.set(again() + 1); }, () => {}), 1500);
    cleanup(() => clearInterval(timer));
  });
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
  void refreshKeys();
  const keys = () => ["left", "right", "fill"].filter(shownKey).map((id) => ({ title: keyOf(id)!.title, keys: shownKey(id) }));
  const system = resource(() => windows.status().then((s) => s.systemSnap, () => false));
  return (
    <View style={{ flex: 1 }}>
      <TitleBar style={{ height: BAR, paddingRight: 14, alignItems: "center", justifyContent: "flex-end" }}><Act title={say("跳过", "Skip")} onPress={props.done} /></TitleBar>
      <View style={{ flex: 1, flexDirection: "row" }}>
        <If when={around() !== null} else={<Allow />}>
        <View style={{ flex: 1, paddingLeft: 40, paddingRight: 20, paddingTop: 8, paddingBottom: 32, gap: 22 }}>
          <Text role="header" style={{ fontSize: 24, fontWeight: 700, color: page().text }}>{moved() ? say("窗口已移动，操作就是这样简单", "That’s all there is to it") : say("先试着移动一个窗口", "Try moving a window")}</Text>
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
              <Text style={{ flex: 1, fontSize: 13, lineHeight: 19, color: page().sub }}>{around.loading() ? "" : say("后面没有其他窗口。请打开一个应用，再返回并点击“重新检查”", "There’s no other window behind this one. Open an app, then come back and click “Check again”")}</Text>
              <Act title={say("重新检查", "Check again")} onPress={() => again.set(again() + 1)} />
            </View>
          }>
            {(one) => (
              <View style={{ minHeight: 60, gap: 8 }}>
                <Text style={{ fontSize: 13, numberOfLines: 1, color: page().sub }}>{say(`将移动此窗口后面的“${one().name}”`, `This moves ${one().name}, right behind this window`)}</Text>
                <View style={{ gap: 8, flexDirection: "row" }}>
                  <Act strong={!moved()} title={say("放到左半屏", "Left half")} onPress={() => go("left")} />
                  <Act title={say("放到右半屏", "Right half")} onPress={() => go("right")} />
                  <If when={moved()}><Act title={say("恢复", "Restore")} onPress={back} /></If>
                </View>
              </View>
            )}
          </If>
        </View>
        </If>
        <View style={{ width: 384 }}>
          <Scroll style={{ flex: 1 }}>
            <View style={{ paddingLeft: 12, paddingRight: 32, paddingTop: 12, paddingBottom: 32, gap: 28 }}>
              <Part title={say("日常使用快捷键", "Use shortcuts day to day")} note={keys().length ? say("现在就可以试用，移动的是最前面的窗口，也就是此窗口", "Press one now. It moves the frontmost window, which is this one") : say("还没有设置快捷键。在“位置”页面点击右下角录制", "No shortcuts yet. Click the bottom-right corner of a tile under Positions to record one")}>
                <Each of={keys()} key={(one) => one.title}>
                  {(one) => (
                    <View style={{ height: 30, flexDirection: "row", alignItems: "center" }}>
                      <Text style={{ width: 84, fontSize: 16, fontWeight: 600, fontFamily: "system-ui", letterSpacing: 1.5, color: accent() }}>{one().keys}</Text>
                      <Text style={{ flex: 1, fontSize: 13, color: page().text }}>{one().title}</Text>
                    </View>
                  )}
                </Each>
              </Part>
              <Part title={say("或拖到屏幕边缘", "Or drag to a screen edge")} note={system() ? say("macOS 自带的平铺功能已开启，窗口由系统放置。如需使用 Atlas，请在系统设置的“窗口”中关闭两个“拖移窗口…”开关", "macOS tiling is on, so it places windows. To use Atlas instead, turn off the two “Drag windows to…” switches under “Windows” in System Settings") : say("拖动标题栏，到屏幕边缘松手：左右为半屏，上方为铺满，四角为四分之一", "Drag a title bar to an edge and release: sides for halves, top to fill, corners for quarters")}>
                <If when={system()}><View style={{ flexDirection: "row" }}><Act title={say("打开系统设置", "Open System Settings")} onPress={() => perform(() => windows.openTiling())} /></View></If>
              </Part>
              <Part title={say("之前使用 Rectangle？", "Coming from Rectangle?")} note={say("在 Rectangle 的设置中导出文件，即可导入快捷键和间距", "Export a file from Rectangle’s settings to import your shortcuts and gap")}>
                <View style={{ flexDirection: "row" }}><Act title={say("选择文件…", "Choose file…")} onPress={() => perform(props.rectangle)} /></View>
              </Part>
              <View style={{ flexDirection: "row" }}><Act strong={moved()} title={say("开始使用", "Get started")} onPress={props.done} /></View>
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
