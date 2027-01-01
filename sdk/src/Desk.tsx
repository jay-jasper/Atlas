// 工具自己的大窗口用的零件：侧栏、顶栏、卡片、按钮。颜色、强调色和字体都跟着这个工具选的风格。
// 不想用就自己画，窗口里全归工具。
import { type InputRef, type JSX, nativeComponent, platform, Scroll, signal, Text, View, type ViewStyle } from "nsh";
import { Input, TitleBar } from "nsh/base";
import { look, problem } from "./host";
import { sign } from "./signs";
import { Tune } from "./Tune";

/** 顶栏多高，红绿灯在里面。 */
export const BAR = 52;
/** 大窗口的颜色：`panel` 是底，`water` 是卡片，`land` 是输入框，`selected` 是选中和鼠标停着。 */
export const page = () => look().page;
/** 这个工具的强调色。 */
export const accent = () => look().accent;
const light = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** 盖在 `color` 上的字用白还是黑。 */
export const inkOn = (color: string) => (1.05 / (light(color) + 0.05) >= 3 ? "#FFFFFF" : "#000000");
/** 给 `#RRGGBB` 加上不透明度。 */
export const fade = (color: string, opacity: number) => color.slice(0, 7) + Math.round(opacity * 255).toString(16).padStart(2, "0");

const NativeSymbol = nativeComponent<{ name: string; size: number; color: string }>("atlas.symbol", { props: ["name", "size", "color"] });
/** 系统符号，写 Mac 的名字；Windows 上换成系统图标字体里意思最近的，没有的不画。只作装饰，旁边要有字或者 `accessibilityLabel`。它不接点击，不然点在图标正中，外面的按钮收不到。 */
export function Symbol(props: { name: string; size?: number; color?: string }) {
  const size = () => props.size ?? 14;
  const color = () => props.color ?? page().sub;
  return <If when={platform.os === "macos"} else={<If when={sign(props.name)}>{(one) => <Text style={{ fontFamily: one().font, fontSize: size() + 1, lineHeight: size() + 3, color: color(), pointerEvents: "none" }}>{one().text}</Text>}</If>}><NativeSymbol name={props.name} size={size()} color={color()} style={{ pointerEvents: "none" }} /></If>;
}

/** 整个窗口：左边侧栏（可以没有），右边内容。 */
export function Desk(props: { side?: JSX.Element; /** 侧栏最底下，不跟着滚，例如设置。 */ foot?: JSX.Element; sideWidth?: number; children?: JSX.Element }) {
  return (
    <View class={look().font} style={{ flex: 1, flexDirection: "row" }}>
      <If when={props.side !== undefined}>
        <View style={{ width: props.sideWidth ?? 212, backgroundColor: look().theme === "system" ? "transparent" : look().colors.fill }}>
          <TitleBar style={{ height: BAR }} />
          <Scroll style={{ flex: 1 }}><View style={{ paddingHorizontal: 10, paddingBottom: 14, gap: 2 }}>{props.side}</View></Scroll>
          <If when={props.foot !== undefined}><View style={{ padding: 10, gap: 2 }}>{props.foot}</View></If>
        </View>
      </If>
      <View style={{ flex: 1, backgroundColor: page().panel }}>
        {props.children}
        <If when={problem()}>
          {(text) => (
            <View role="alert" style={{ paddingVertical: 9, paddingHorizontal: 22, gap: 9, flexDirection: "row", alignItems: "center", borderTopWidth: 1, borderColor: page().shore, backgroundColor: page().water }}>
              <Symbol name="exclamationmark.triangle.fill" size={13} color={accent()} />
              <Text style={{ flex: 1, fontSize: 13, lineHeight: 18, color: page().text }}>{text()}</Text>
            </View>
          )}
        </If>
      </View>
    </View>
  );
}

/** 侧栏里一组的名字。 */
export function SideHead(props: { children: string; action?: JSX.Element }) {
  return (
    <View style={{ marginTop: 14, marginBottom: 3, paddingHorizontal: 10, minHeight: 18, flexDirection: "row", alignItems: "center" }}>
      <Text role="header" style={{ flex: 1, fontSize: 11, fontWeight: 600, color: page().sub }}>{props.children}</Text>
      {props.action}
    </View>
  );
}

export interface SideItemProps {
  title: string;
  /** 系统符号的名字，或者自己画一个。 */
  symbol?: string;
  icon?: JSX.Element;
  /** 右边的数字或小字。 */
  count?: string | number;
  on?: boolean;
  onPress: () => void;
}
export function SideItem(props: SideItemProps) {
  const ink = () => inkOn(accent());
  return (
    <View
      role="tab"
      accessibilityLabel={props.title}
      accessibilityState={{ selected: props.on === true }}
      onPress={props.onPress}
      hoverStyle={props.on ? undefined : { backgroundColor: page().selected }}
      style={{ height: 32, paddingHorizontal: 10, gap: 9, borderRadius: 9, flexDirection: "row", alignItems: "center", backgroundColor: props.on ? accent() : "transparent" }}
    >
      <If when={props.icon !== undefined || props.symbol}>
        <View style={{ width: 20, alignItems: "center" }}>
          <If when={props.icon === undefined} else={props.icon}><Symbol name={props.symbol ?? ""} size={13} color={props.on ? ink() : accent()} /></If>
        </View>
      </If>
      <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, fontWeight: props.on ? 600 : 400, color: props.on ? ink() : page().text }}>{props.title}</Text>
      <Text style={{ fontSize: 12, fontVariant: ["tabular-nums"], color: props.on ? ink() : page().sub }}>{props.count === undefined ? "" : String(props.count)}</Text>
    </View>
  );
}

/** 内容最上面一条：标题，右边放按钮，最右边是换样子和设置。没有侧栏时用 `clear` 让开红绿灯。 */
export function DeskBar(props: { title: string; note?: string; clear?: boolean; children?: JSX.Element }) {
  return (
    <TitleBar style={{ height: BAR, paddingLeft: props.clear ? 98 : 22, paddingRight: 16, gap: 10, alignItems: "center" }}>
      <Text role="header" style={{ flexShrink: 0, fontSize: 17, fontWeight: 700, color: page().text }}>{props.title}</Text>
      <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{props.note ?? ""}</Text>
      {props.children}
      <Tune />
    </TitleBar>
  );
}

export interface ActProps {
  title: string;
  symbol?: string;
  /** 只显示图标，`title` 念给读屏软件。 */
  bare?: boolean;
  /** 这一处最该点的。 */
  strong?: boolean;
  /** 开着的开关，例如“只看置顶”。 */
  on?: boolean;
  disabled?: boolean;
  onPress: () => unknown;
}
/** 圆头的按钮。 */
export function Act(props: ActProps) {
  const ink = () => (props.strong ? inkOn(accent()) : props.on ? accent() : page().text);
  return (
    <View
      role="button"
      accessibilityLabel={props.title}
      accessibilityState={props.on === undefined ? undefined : { pressed: props.on }}
      disabled={props.disabled}
      onPress={() => void props.onPress()}
      hoverStyle={props.strong ? { opacity: 0.88 } : { backgroundColor: page().shore }}
      activeStyle={{ opacity: 0.65 }}
      disabledStyle={{ opacity: 0.45 }}
      style={{
        height: 28, minWidth: 28, paddingHorizontal: props.bare ? 0 : 12, gap: 6, borderRadius: 14, flexDirection: "row", alignItems: "center", justifyContent: "center",
        backgroundColor: props.strong ? accent() : props.bare && !props.on ? "transparent" : page().selected,
      }}
    >
      <If when={props.symbol}>{(name) => <Symbol name={name()} size={13} color={ink()} />}</If>
      <If when={!props.bare}><Text style={{ fontSize: 13, fontWeight: 500, numberOfLines: 1, color: ink() }}>{props.title}</Text></If>
    </View>
  );
}

/** 几样里选一样，横着排。 */
export function Segments<T extends string>(props: { label: string; value: T; options: { value: T; title: string }[]; onChange: (value: T) => void }) {
  return (
    <View role="radiogroup" accessibilityLabel={props.label} style={{ height: 28, padding: 2, borderRadius: 14, flexDirection: "row", backgroundColor: page().selected }}>
      <Each of={props.options} key={(one) => one.value}>
        {(one) => {
          const on = () => props.value === one().value;
          return (
            <View
              role="radio"
              accessibilityLabel={one().title}
              accessibilityState={{ checked: on() }}
              onPress={() => props.onChange(one().value)}
              style={{ height: 24, paddingHorizontal: 12, borderRadius: 12, justifyContent: "center", backgroundColor: on() ? accent() : "transparent" }}
            >
              <Text style={{ fontSize: 12, fontWeight: on() ? 600 : 400, color: on() ? inkOn(accent()) : page().text }}>{one().title}</Text>
            </View>
          );
        }}
      </Each>
    </View>
  );
}

export interface SearchBoxProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onSubmit?: () => void;
  width?: number;
  handle?: (input: InputRef) => void;
}
export function SearchBox(props: SearchBoxProps) {
  const focused = signal(false);
  return (
    <View style={{ width: props.width, height: 28, paddingHorizontal: 10, gap: 7, borderRadius: 14, flexDirection: "row", alignItems: "center", backgroundColor: page().selected, boxShadow: focused() ? `0 0 0 2px ${fade(accent(), 0.55)}` : "none" }}>
      <Symbol name="magnifyingglass" size={12} />
      <Input
        ref={(node) => props.handle?.(node)}
        autoCorrect={false}
        autoCapitalize="none"
        accessibilityLabel={props.label}
        placeholder={props.label}
        value={props.value}
        onChange={({ value }) => props.onChange(value)}
        onSubmit={() => props.onSubmit?.()}
        onFocus={() => focused.set(true)}
        onBlur={() => focused.set(false)}
        style={{ flex: 1, height: 26, fontSize: 13, color: page().text, placeholderColor: page().sub }}
      />
    </View>
  );
}

/** 一块卡片。 */
export function Sheet(props: { style?: ViewStyle; children?: JSX.Element }) {
  return <View style={{ borderRadius: 14, overflow: "hidden", backgroundColor: page().water, ...props.style }}>{props.children}</View>;
}

/** 空着的时候：现在怎样，能做什么。 */
export function Nothing(props: { symbol: string; title: string; note?: string; children?: JSX.Element }) {
  return (
    <View style={{ flex: 1, minHeight: 220, padding: 32, gap: 8, alignItems: "center", justifyContent: "center" }}>
      <View style={{ width: 64, height: 64, marginBottom: 8, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: fade(accent(), 0.14) }}><Symbol name={props.symbol} size={26} color={accent()} /></View>
      <Text style={{ fontSize: 15, fontWeight: 600, color: page().text }}>{props.title}</Text>
      <If when={props.note}>{(note) => <Text style={{ maxWidth: 380, fontSize: 13, lineHeight: 19, textAlign: "center", color: page().sub }}>{note()}</Text>}</If>
      <View style={{ marginTop: 8, flexDirection: "row", gap: 8 }}>{props.children}</View>
    </View>
  );
}
