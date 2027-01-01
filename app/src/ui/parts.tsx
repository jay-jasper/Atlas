// 几个页面都用的小零件。Mac 上是真的系统控件，其他平台先画一个。
import { accentColor, context, effect, type JSX, keymap, nativeComponent, type NativeComponentRef, platform, signal, Text, View, type ViewRef } from "nsh";
import { ShortcutInput, Switch } from "nsh/base";
import { sign } from "../../../sdk/src/signs";
import { t } from "../text";
import { isSought } from "../find";
import { cardColors, isDark, isPlain, skin } from "../state";
import { alpha, type Colors, contrast, type Skin } from "../theme";

const mac = platform.os === "macos";
/** 主题自己的强调色；跟随系统时用系统的，系统不说就用蓝色。 */
export const accentOf = (of: Skin) => of.accent ?? accentColor() ?? "#0A66D0";
export const accent = () => accentOf(skin());
/** 系统的控件只认系统的强调色，换了主题就自己画，颜色才对得上。 */
const native = () => mac && isPlain();

const NativeButton = nativeComponent<{ title: string; primary?: boolean; dark: boolean }, { fire: null }>("atlas.button", {
  props: ["title", "primary", "dark"], events: ["fire"],
});
const NativeSwitch = nativeComponent<{ on: boolean; dark: boolean }, { change: { on: boolean } }>("atlas.switch", {
  props: ["on", "dark"], events: ["change"],
});
const NativeChoice = nativeComponent<{ options: [string, string][]; value: string; dark: boolean }, { change: { value: string } }>("atlas.choice", {
  props: ["options", "value", "dark"], events: ["change"],
});
const NativeSymbol = nativeComponent<{ name: string; size: number; color: string }>("atlas.symbol", { props: ["name", "size", "color"] });

/** 里面的控件用深色还是浅色。 */
export const Dark = context<() => boolean>(isDark);
/** 工具详情这类两处都用的，颜色跟着所在的窗口：面板底是玻璃，主界面底不透明。 */
export const Look = context<() => Colors>(cardColors);
/** 强调色上的字：黄色这类浅的用黑字。 */
export const inkOn = (color: string) => (contrast("#FFFFFF", color) >= 3 ? "#FFFFFF" : "#000000");
export const onAccent = () => inkOn(accent());
const Grouped = context(false);

/** 卡片外面的边和影子，只有玻璃拟态有。 */
export const edge = () => skin().edge ?? "none";

/** 一组行，像"系统设置"里的圆角框。 */
export function Group(props: { colors: Colors; children?: JSX.Element }) {
  return (
    <View role="group" style={{ borderRadius: 12, overflow: "hidden", backgroundColor: props.colors.water, boxShadow: edge() }}>
      {/* 每行底下有一条线，最后一条推到框外 */}
      <View style={{ marginBottom: -1 }}><Grouped.Provider value={true}>{props.children}</Grouped.Provider></View>
    </View>
  );
}

export function Line(props: { colors: Colors; title: string; note?: string | null; /** 放在名字左边的图标。 */ icon?: JSX.Element; /** 这一行是哪项设置，见 `find.ts`；从搜索里点过来会亮着，滚到眼前。 */ find?: string; children?: JSX.Element }) {
  const grouped = Grouped();
  const lit = () => props.find !== undefined && isSought(props.find);
  let row: ViewRef | undefined;
  effect(() => {
    if (lit()) setTimeout(() => row?.reveal({ vertical: "nearest" }), 60);
  });
  return (
    <View
      ref={(node) => (row = node)}
      style={{
        backgroundColor: lit() ? alpha(accent(), 0.14) : "transparent",
        minHeight: grouped ? 46 : 38, paddingVertical: grouped ? 8 : 6, flexDirection: "row", alignItems: "center", gap: 12,
        marginLeft: grouped ? 14 : 0, paddingRight: grouped ? 14 : 0,
        borderBottomWidth: grouped ? 1 : 0, borderColor: alpha(props.colors.text, 0.1),
      }}
    >
      {props.icon}
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ fontSize: 13, color: props.colors.text }}>{props.title}</Text>
        <If when={props.note}>{(note) => <Text style={{ fontSize: 12, color: props.colors.sub }}>{note()}</Text>}</If>
      </View>
      {props.children}
    </View>
  );
}

export function Button(props: { colors: Colors; title: string; /** 几个按钮字一样时，读屏软件要念全。 */ label?: string; primary?: boolean; onPress: () => void }) {
  const dark = Dark();
  return (
    <If when={native()} else={
      <View
        role="button"
        accessibilityLabel={props.label ?? props.title}
        onPress={props.onPress}
        hoverStyle={{ opacity: 0.86 }}
        activeStyle={{ opacity: 0.65 }}
        style={{ height: 26, paddingHorizontal: 12, borderRadius: 13, justifyContent: "center", backgroundColor: props.primary ? accent() : props.colors.selected }}
      >
        <Text style={{ fontSize: 13, fontWeight: 500, numberOfLines: 1, color: props.primary ? onAccent() : props.colors.text }}>{props.title}</Text>
      </View>
    }>
      <View role="button" accessibilityLabel={props.label ?? props.title} onPress={props.onPress}>
        <NativeButton title={props.title} primary={props.primary ?? false} dark={dark()} onFire={props.onPress} style={{ minWidth: 40, minHeight: 20 }} />
      </View>
    </If>
  );
}

export function Toggle(props: { label: string; on: boolean; onChange: (on: boolean) => unknown }) {
  const dark = Dark();
  let control: NativeComponentRef | undefined;
  const change = async (on: boolean) => {
    await props.onChange(on);
    control?.command("settle"); // 没改成时回到原来的样子
  };
  return (
    <If when={native()} else={
      <Switch
        accessibilityLabel={props.label}
        checked={props.on}
        onChange={({ checked }) => props.onChange(checked)}
        trackClass="w-10 h-6 p-0.5 rounded-full"
        trackStyle={{ backgroundColor: props.on ? accent() : dark() ? "#77777D" : "#8E8E93" }}
        thumbClass="size-5 rounded-full bg-white checked:translate-x-4"
      />
    }>
      <View role="switch" accessibilityLabel={props.label} accessibilityState={{ checked: props.on }} onPress={() => void change(!props.on)}>
        <NativeSwitch ref={(node) => (control = node)} on={props.on} dark={dark()} onChange={({ on }) => void change(on)} style={{ minWidth: 36, minHeight: 20 }} />
      </View>
    </If>
  );
}

/** 几个里选一个。 */
export function Choice<T extends string>(props: { colors: Colors; label: string; options: { value: T; title: string }[]; value: T; onChange: (value: T) => void }) {
  const dark = Dark();
  let control: NativeComponentRef | undefined;
  if (mac) {
    return (
      <View
        role="combobox"
        accessibilityLabel={props.label}
        accessibilityValue={{ text: props.options.find((o) => o.value === props.value)?.title ?? "" }}
        onPress={() => control?.command("open")}
      >
        <NativeChoice
          ref={(node) => (control = node)}
          testID={`choice ${props.label}`}
          options={props.options.map((o): [string, string] => [o.value, o.title])}
          value={props.value}
          dark={dark()}
          onChange={({ value }) => props.onChange(value as T)}
          style={{ minWidth: 60, minHeight: 20 }}
        />
      </View>
    );
  }
  return (
    <View role="radiogroup" accessibilityLabel={props.label} style={{ flexDirection: "row", gap: 4 }}>
      <Each of={props.options} key={(o) => o.value}>
        {(option) => (
          <View
            role="radio"
            accessibilityState={{ checked: props.value === option().value }}
            onPress={() => props.onChange(option().value)}
            style={{
              height: 28, paddingHorizontal: 10, borderRadius: 6, justifyContent: "center",
              backgroundColor: props.value === option().value ? props.colors.selected : "transparent",
            }}
          >
            <Text style={{ fontSize: 13, color: props.colors.text }}>{option().title}</Text>
          </View>
        )}
      </Each>
    </View>
  );
}

const CAPS: Record<string, string> = mac
  ? { mod: "⌘", cmd: "⌘", ctrl: "⌃", alt: "⌥", shift: "⇧", enter: "↩", escape: "esc", up: "↑", down: "↓", left: "←", right: "→" }
  : { mod: "Ctrl", ctrl: "Ctrl", alt: "Alt", shift: "Shift", enter: "Enter", escape: "Esc", up: "↑", down: "↓", left: "←", right: "→" };
const cap = (key: string) => (key === "space" ? t("key.space") : (CAPS[key] ?? key.toUpperCase()));

/** 快捷键画成键帽。 */
export function Keys(props: { keys: string; colors: Colors; big?: boolean }) {
  const size = () => (props.big ? 44 : 20);
  return (
    <View accessible accessibilityLabel={keymap.label(props.keys)} style={{ flexDirection: "row", gap: props.big ? 8 : 3 }}>
      <Each of={props.keys.split("+")} key="index">
        {(key) => (
          <View
            style={{
              minWidth: size(), height: size(), paddingHorizontal: props.big ? 14 : 5, borderRadius: props.big ? 12 : 5, alignItems: "center", justifyContent: "center",
              backgroundColor: props.big ? props.colors.land : props.colors.selected,
              boxShadow: props.big ? `0 1px 0 1px ${alpha(props.colors.text, 0.14)}, 0 3px 8px rgba(0, 0, 0, 0.10)` : "none",
            }}
          >
            <Text style={{ fontSize: props.big ? 18 : 11, fontWeight: 500, color: props.big ? props.colors.text : props.colors.sub }}>{cap(key())}</Text>
          </View>
        )}
      </Each>
    </View>
  );
}

/** 圆头的小按钮：装、更新、打开。`strong` 是这一处最该点的。 */
export function Pill(props: { colors: Colors; title: string; label?: string; strong?: boolean; disabled?: boolean; onPress: () => void }) {
  return (
    <View
      role="button"
      accessibilityLabel={props.label ?? props.title}
      disabled={props.disabled}
      onPress={props.onPress}
      hoverStyle={{ opacity: 0.86 }}
      activeStyle={{ opacity: 0.65 }}
      disabledStyle={{ opacity: 0.55 }}
      style={{ height: 28, minWidth: 56, paddingHorizontal: 14, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: props.strong ? accent() : props.colors.selected }}
    >
      <Text style={{ fontSize: 13, fontWeight: 600, numberOfLines: 1, color: props.strong ? onAccent() : props.colors.text }}>{props.title}</Text>
    </View>
  );
}

/** 一页分几栏，挑一栏看。名字后面可以带个数。 */
export function Segments<T extends string>(props: { colors: Colors; label: string; value: T; options: { value: T; title: string; count?: number | null }[]; onChange: (value: T) => void }) {
  const dark = Dark();
  return (
    <View role="radiogroup" accessibilityLabel={props.label} style={{ alignSelf: "flex-start", padding: 3, gap: 2, borderRadius: 11, flexDirection: "row", backgroundColor: alpha(props.colors.text, 0.07) }}>
      <Each of={props.options} key={(one) => one.value}>
        {(one) => {
          const on = () => props.value === one().value;
          return (
            <View
              role="radio"
              accessibilityLabel={one().title}
              accessibilityState={{ checked: on() }}
              onPress={() => props.onChange(one().value)}
              hoverStyle={on() ? undefined : { backgroundColor: alpha(props.colors.text, 0.05) }}
              style={{ height: 26, paddingHorizontal: 13, gap: 6, borderRadius: 8, flexDirection: "row", alignItems: "center", backgroundColor: on() ? (dark() ? alpha(props.colors.text, 0.18) : props.colors.water) : "transparent", boxShadow: on() ? "0 1px 3px rgba(0, 0, 0, 0.14)" : "none" }}
            >
              <Text style={{ fontSize: 13, fontWeight: on() ? 600 : 400, color: props.colors.text }}>{one().title}</Text>
              <If when={one().count}>{(count) => <Text style={{ fontSize: 12, fontVariant: ["tabular-nums"], color: props.colors.sub }}>{String(count())}</Text>}</If>
            </View>
          );
        }}
      </Each>
    </View>
  );
}

/** 空着的时候：说清楚现在怎样、能做什么。 */
export function Empty(props: { colors: Colors; symbol: string; title: string; note?: string; children?: JSX.Element }) {
  return (
    <View style={{ flex: 1, minHeight: 260, padding: 32, gap: 8, alignItems: "center", justifyContent: "center" }}>
      <View style={{ width: 64, height: 64, marginBottom: 8, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: props.colors.shore }}>
        <Symbol name={props.symbol} size={26} color={props.colors.sub} />
      </View>
      <Text style={{ fontSize: 15, fontWeight: 600, color: props.colors.text }}>{props.title}</Text>
      <If when={props.note}>{(note) => <Text style={{ maxWidth: 360, fontSize: 13, lineHeight: 19, textAlign: "center", color: props.colors.sub }}>{note()}</Text>}</If>
      <View style={{ marginTop: 8, flexDirection: "row", gap: 8 }}>{props.children}</View>
    </View>
  );
}

/** 系统符号，写 Mac 的名字；Windows 上换成系统图标字体里意思最近的，对照表在 `sdk/src/signs.json`。 */
export function Symbol(props: { name: string; size: number; color: string }) {
  return <If when={mac} else={<If when={sign(props.name)}>{(one) => <Text style={{ fontFamily: one().font, fontSize: props.size + 1, lineHeight: props.size + 3, color: props.color, pointerEvents: "none" }}>{one().text}</Text>}</If>}><NativeSymbol name={props.name} size={props.size} color={props.color} style={{ pointerEvents: "none" }} /></If>;
}

/** 输入框的样子，正在输入时外面一圈强调色。 */
export const fieldStyle = (colors: Colors, focused = false) => ({
  height: 24, paddingHorizontal: 7, borderRadius: 6, borderWidth: 1, fontSize: 13, color: colors.text, backgroundColor: colors.land,
  borderColor: focused ? accent() : alpha(colors.text, 0.16), boxShadow: focused ? `0 0 0 2.5px ${alpha(accent(), 0.4)}` : "none",
  justifyContent: "center" as const,
});

/** 录快捷键的框。 */
export function KeyField(props: { colors: Colors; label: string; value: string; /** 一出现就开始录。 */ now?: boolean; onChange: (keys: string) => unknown }) {
  const focused = signal(false);
  return (
    <ShortcutInput
      ref={(node: ViewRef) => props.now && setTimeout(() => node.focus(), 0)}
      accessibilityLabel={props.label}
      placeholder={t(focused() ? "shortcut.record" : "shortcut.add")}
      value={props.value}
      onChange={({ value }) => void props.onChange(value)}
      onFocus={() => focused.set(true)}
      onBlur={() => focused.set(false)}
      class="text-sm"
      style={{ ...fieldStyle(props.colors, focused()), minWidth: 110 }}
    />
  );
}

/** 小窗最下面靠右的一排按钮。 */
export const Buttons = (props: { children?: JSX.Element }) => <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8 }}>{props.children}</View>;

export function Heading(props: { colors: Colors; children: string }) {
  return <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: props.colors.text }}>{props.children}</Text>;
}
