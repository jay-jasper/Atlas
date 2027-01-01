// 大窗口里几页共用的零件。
import { accent, Act, fade, type FrontWindow, page, perform, type Rect, say, Symbol, windows } from "atlas-sdk";
import { type JSX, platform, signal, Text, View, type ViewStyle } from "nsh";
import { Input, ShortcutInput } from "nsh/base";
import { keyOf, record } from "./keys";

/** 图纸右下角那种标题栏的一格。 */
export function Box(props: { caption: string; width?: number; flex?: boolean; children?: unknown }) {
  return (
    <View style={{ flex: props.flex ? 1 : undefined, minWidth: 0, width: props.width, paddingHorizontal: 16, gap: 3, justifyContent: "center", borderRightWidth: 1, borderColor: page().shore }}>
      <Text style={{ fontSize: 11, numberOfLines: 1, color: page().sub }}>{props.caption}</Text>
      {props.children as never}
    </View>
  );
}

export function NameBox(props: { hint: string; value: string; onChange: (value: string) => void; onSubmit: () => void }) {
  const focused = signal(false);
  return (
    <Input
      autoCorrect={false}
      accessibilityLabel={say("名称", "Name")}
      placeholder={props.hint}
      maxLength={100}
      value={props.value}
      onChange={({ value }) => props.onChange(value)}
      onSubmit={props.onSubmit}
      onFocus={() => focused.set(true)}
      onBlur={() => focused.set(false)}
      style={{ height: 28, marginHorizontal: -8, paddingHorizontal: 8, borderRadius: 7, fontSize: 15, fontWeight: 600, color: page().text, placeholderColor: page().sub, backgroundColor: page().selected, boxShadow: focused() ? `0 0 0 2px ${fade(accent(), 0.55)}` : "none" }}
    />
  );
}

/** 一条命令现在的快捷键，点了就录。用不了的换个颜色。 */
export function KeyChip(props: { id: string; title: string; /** 小图下面用的，矮一点。 */ small?: boolean }) {
  const focused = signal(false);
  const wrong = () => !!keyOf(props.id)?.problem;
  return (
    <ShortcutInput
      accessibilityLabel={say(`${props.title}的快捷键`, `Shortcut for ${props.title}`)}
      placeholder={say("录制", "Record")}
      value={keyOf(props.id)?.keys ?? ""}
      onChange={({ value }) => void record(props.id, value)}
      onFocus={() => focused.set(true)}
      onBlur={() => focused.set(false)}
      class="text-xs font-[system-ui]" // 等宽字体里 ⌃⌥⇧⌘ 挤成一团，键一律用系统字体
      hoverStyle={{ backgroundColor: page().shore }}
      style={{ ...{ color: wrong() ? WRONG() : keyOf(props.id)?.keys ? page().text : fade(page().sub, 0.8) }, height: props.small ? 20 : 24, paddingHorizontal: 7, borderRadius: 6, justifyContent: "center", backgroundColor: page().selected, boxShadow: focused() ? `0 0 0 2px ${accent()}` : wrong() ? `0 0 0 1px ${fade(WRONG(), 0.6)}` : "none" }}
    />
  );
}
/** 用不了的键。跟着底色深浅换，两边都看得清。 */
export const WRONG = () => (parseInt(page().panel.slice(1, 3), 16) > 127 ? "#B3261E" : "#FF9A8F");

/** 一个位置的小图。 */
export function Thumb(props: { frame: Rect; screen: FrontWindow["screens"][number]; width: number; height: number; strong?: boolean }) {
  const size = () => {
    const [, , w, h] = props.screen.area;
    const scale = Math.min(props.width / w, props.height / h);
    return [Math.round(w * scale), Math.round(h * scale)] as const;
  };
  const part = (at: number, long: number) => ({ from: 2 + at * (long - 4), of: (n: number) => Math.max(2, n * (long - 4)) });
  return (
    <View style={{ width: props.width, height: props.height, alignItems: "center", justifyContent: "center", pointerEvents: "none" }}>
      <View style={{ width: size()[0], height: size()[1], borderRadius: 4, backgroundColor: fade(page().text, 0.13) }}>
        <View style={{ position: "absolute", left: part(props.frame[0], size()[0]).from, top: part(props.frame[1], size()[1]).from, width: part(0, size()[0]).of(props.frame[2]), height: part(0, size()[1]).of(props.frame[3]), borderRadius: 2, backgroundColor: props.strong === false ? fade(page().text, 0.45) : accent() }} />
      </View>
    </View>
  );
}

/** 按真实比例画的一块屏幕。里面的东西用 `at` 摆，写的是能放窗口那部分的比例。 */
export function Monitor(props: { screen: FrontWindow["screens"][number]; label?: string; onPress?: () => void; children: (at: (frame: Rect) => ViewStyle, size: () => { width: number; height: number }) => JSX.Element }) {
  const room = signal({ width: 0, height: 0 });
  const scale = () => Math.max(0, Math.min((room().width - 16) / props.screen.frame[2], (room().height - 16) / props.screen.frame[3]));
  const size = () => ({ width: props.screen.frame[2] * scale(), height: props.screen.frame[3] * scale() });
  const at = ([x, y, w, h]: Rect): ViewStyle => {
    const [[fx, fy], [ax, ay, aw, ah]] = [props.screen.frame, props.screen.area];
    return { position: "absolute", left: (ax - fx + x * aw) * scale(), top: (ay - fy + y * ah) * scale(), width: w * aw * scale(), height: h * ah * scale() };
  };
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }} onLayout={({ bounds }) => room.set(bounds.size)}>
      <If when={room().width}>
        <View role="group" accessibilityLabel={props.label} onPress={props.onPress} style={{ ...size(), borderRadius: 12, overflow: "hidden", backgroundColor: page().shore, boxShadow: `0 0 0 6px ${fade(page().text, 0.8)}, 0 18px 40px rgba(0, 0, 0, 0.2)` }}>
          <View style={{ height: Math.max(0, props.screen.area[1] - props.screen.frame[1]) * scale(), backgroundColor: fade(page().text, 0.1), pointerEvents: "none" }} />
          {props.children(at, size)}
        </View>
      </If>
    </View>
  );
}

/** 去要权限：问一次正在用的窗口，没允许时 Atlas 自己会带用户去系统设置。 */
const ask = () => perform(() => windows.front());
/** Atlas 还不能动窗口。`slim` 是别的页最上面一条。 */
export function Allow(props: { slim?: boolean }) {
  const steps = () => [
    say("点击下方的“前往允许”，打开系统设置", "Click “Allow” below to open System Settings"),
    say("在“隐私与安全性”的“辅助功能”中，打开 Atlas 旁边的开关", "Under Privacy & Security, choose Accessibility and turn on Atlas"),
    say("返回这里，即可使用", "Come back here, and it’s ready to use"),
  ];
  return (
    <If when={!props.slim} else={
      <View role="alert" style={{ paddingHorizontal: 22, paddingVertical: 9, gap: 10, flexDirection: "row", alignItems: "center", borderTopWidth: 1, borderColor: page().shore, backgroundColor: page().water }}>
        <Symbol name="lock.fill" size={12} color={accent()} />
        <Text style={{ flex: 1, fontSize: 13, color: page().text }}>{say("Atlas 尚无法移动窗口。你可以先更改设置，允许后即可生效", "Atlas can’t move windows yet. Changes here take effect once you allow it")}</Text>
        <Act strong title={say("前往允许", "Allow")} onPress={ask} />
      </View>
    }>
      <View style={{ flex: 1, padding: 32, gap: 10, alignItems: "center", justifyContent: "center" }}>
        <View style={{ width: 132, height: 84, marginBottom: 14, borderRadius: 12, backgroundColor: page().shore, boxShadow: `0 0 0 5px ${fade(page().text, 0.8)}` }}>
          <View style={{ position: "absolute", left: 6, top: 12, width: 58, bottom: 6, borderRadius: 5, backgroundColor: fade(accent(), 0.3) }} />
          <View style={{ position: "absolute", left: 46, top: 24, width: 62, height: 44, borderRadius: 6, alignItems: "center", justifyContent: "center", backgroundColor: page().water, boxShadow: "0 2px 8px rgba(0, 0, 0, 0.2)" }}><Symbol name="lock.fill" size={18} color={accent()} /></View>
        </View>
        <Text role="header" style={{ fontSize: 22, fontWeight: 700, color: page().text }}>{say("先允许 Atlas 移动窗口", "First, allow Atlas to move windows")}</Text>
        <Text style={{ maxWidth: 420, fontSize: 13, lineHeight: 20, textAlign: "center", color: page().sub }}>{platform.os === "macos" ? say("macOS 需要你授权后，Atlas 才能移动其他应用的窗口。授权前，快捷键和屏幕边缘都无法使用。", "macOS needs your permission before Atlas can move other apps’ windows. Until then, shortcuts and screen edges don’t work.") : say("系统尚未允许 Atlas 移动其他应用的窗口。", "The system hasn’t let Atlas move other apps’ windows yet.")}</Text>
        <If when={platform.os === "macos"}>
          <View style={{ marginTop: 10, marginBottom: 14, gap: 12 }}>
            <Each of={steps()} key="index">
              {(step, i) => (
                <View style={{ gap: 11, flexDirection: "row", alignItems: "center" }}>
                  <View style={{ width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center", backgroundColor: fade(accent(), 0.16) }}><Text style={{ fontSize: 12, fontWeight: 700, color: accent() }}>{String(i() + 1)}</Text></View>
                  <Text style={{ fontSize: 13, color: page().text }}>{step()}</Text>
                </View>
              )}
            </Each>
          </View>
        </If>
        <Act strong title={say("前往允许", "Allow")} onPress={ask} />
      </View>
    </If>
  );
}

/** 拖哪条边时指针的样子，按 `board.ts` 的 `Hold` 写。 */
export const CURSORS: Record<string, ViewStyle["cursor"]> = { "0,0": "move", "-1,0": "ew-resize", "1,0": "ew-resize", "0,-1": "ns-resize", "0,1": "ns-resize", "-1,-1": "nwse-resize", "1,1": "nwse-resize", "1,-1": "nesw-resize", "-1,1": "nesw-resize" };
