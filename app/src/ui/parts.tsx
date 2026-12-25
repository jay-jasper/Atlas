// 几个页面都用的小零件。Mac 上是真的系统控件，其他平台先画一个。
import { accentColor, colorScheme, context, type JSX, nativeComponent, type NativeComponentRef, platform, signal, Text, View } from "nsh";
import { ShortcutInput, Switch } from "nsh/base";
import { t } from "nsh/i18n";
import { isDark } from "../state";
import { alpha, type Colors } from "../theme";

const mac = platform.os === "macos";
/** 系统强调色；系统不说时用蓝色。 */
export const accent = () => accentColor() ?? "#0A66D0";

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

/** 里面的控件用深色还是浅色。面板跟主题，普通窗口跟系统。 */
export const Dark = context<() => boolean>(isDark);
/** 普通窗口跟系统，不跟面板的主题。 */
export const systemDark = () => colorScheme() === "dark";
const Grouped = context(false);

/** 一组行，像"系统设置"里的圆角框。 */
export function Group(props: { colors: Colors; children?: JSX.Element }) {
  return (
    <View role="group" style={{ borderRadius: 10, overflow: "hidden", backgroundColor: props.colors.water }}>
      {/* 每行底下有一条线，最后一条推到框外 */}
      <View style={{ marginBottom: -1 }}><Grouped.Provider value={true}>{props.children}</Grouped.Provider></View>
    </View>
  );
}

export function Line(props: { colors: Colors; title: string; note?: string | null; children?: JSX.Element }) {
  const grouped = Grouped();
  return (
    <View
      style={{
        minHeight: grouped ? 42 : 38, paddingVertical: 6, flexDirection: "row", alignItems: "center", gap: 12,
        marginLeft: grouped ? 12 : 0, paddingRight: grouped ? 12 : 0,
        borderBottomWidth: grouped ? 1 : 0, borderColor: alpha(props.colors.text, 0.1),
      }}
    >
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
  if (mac) {
    return (
      <View role="button" accessibilityLabel={props.label ?? props.title} onPress={props.onPress}>
        <NativeButton title={props.title} primary={props.primary ?? false} dark={dark()} onFire={props.onPress} style={{ minWidth: 40, minHeight: 20 }} />
      </View>
    );
  }
  return (
    <View
      role="button"
      accessibilityLabel={props.label ?? props.title}
      onPress={props.onPress}
      style={{ height: 28, paddingHorizontal: 12, borderRadius: 6, justifyContent: "center", backgroundColor: props.primary ? accent() : props.colors.selected }}
    >
      <Text style={{ fontSize: 13, color: props.primary ? "#FFFFFF" : props.colors.text }}>{props.title}</Text>
    </View>
  );
}

export function Toggle(props: { label: string; on: boolean; onChange: (on: boolean) => unknown }) {
  const dark = Dark();
  let control: NativeComponentRef | undefined;
  const change = async (on: boolean) => {
    await props.onChange(on);
    control?.command("settle"); // 没改成时回到原来的样子
  };
  if (mac) {
    return (
      <View role="switch" accessibilityLabel={props.label} accessibilityState={{ checked: props.on }} onPress={() => void change(!props.on)}>
        <NativeSwitch ref={(node) => (control = node)} on={props.on} dark={dark()} onChange={({ on }) => void change(on)} style={{ minWidth: 36, minHeight: 20 }} />
      </View>
    );
  }
  return (
    <Switch
      accessibilityLabel={props.label}
      checked={props.on}
      onChange={({ checked }) => props.onChange(checked)}
      trackClass="w-10 h-6 p-0.5 rounded-full bg-zinc-500"
      trackStyle={{ backgroundColor: props.on ? accent() : undefined }}
      thumbClass="size-5 rounded-full bg-white checked:translate-x-4"
    />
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
          testID="choice"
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

/** 系统符号，只有 Mac 有；只作装饰，旁边一定有字。 */
export function Symbol(props: { name: string; size: number; color: string }) {
  return <If when={mac}><NativeSymbol name={props.name} size={props.size} color={props.color} /></If>;
}

/** 输入框的样子，正在输入时外面一圈强调色。 */
export const fieldStyle = (colors: Colors, focused = false) => ({
  height: 24, paddingHorizontal: 7, borderRadius: 6, borderWidth: 1, fontSize: 13, color: colors.text, backgroundColor: colors.land,
  borderColor: focused ? accent() : alpha(colors.text, 0.16), boxShadow: focused ? `0 0 0 2.5px ${alpha(accent(), 0.4)}` : "none",
  justifyContent: "center" as const,
});

/** 录快捷键的框。 */
export function KeyField(props: { colors: Colors; label: string; value: string; onChange: (keys: string) => unknown }) {
  const focused = signal(false);
  return (
    <ShortcutInput
      accessibilityLabel={props.label}
      placeholder={t("shortcut.record")}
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
