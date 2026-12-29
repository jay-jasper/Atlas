// 表单用的控件。Mac 上按钮、开关、下拉菜单是真的系统控件，由 Atlas 登记；其他平台先画一个。
import { type InputRef, type JSX, nativeComponent, type NativeComponentRef, platform, Scroll, Text, View } from "nsh";
import { Input, Switch } from "nsh/base";
import { inkOn } from "./Desk";
import { colors, look } from "./host";

const mac = platform.os === "macos";
/** 系统的控件只认系统的强调色，换了主题就自己画，颜色才对得上。 */
const native = () => mac && look().theme === "system";
const NativeButton = nativeComponent<{ title: string; dark: boolean }, { fire: null }>("atlas.button", { props: ["title", "dark"], events: ["fire"] });
const NativeSwitch = nativeComponent<{ on: boolean; dark: boolean }, { change: { on: boolean } }>("atlas.switch", { props: ["on", "dark"], events: ["change"] });
const NativeChoice = nativeComponent<{ options: [string, string][]; value: string; dark: boolean }, { change: { value: string } }>("atlas.choice", {
  props: ["options", "value", "dark"], events: ["change"],
});

export function Form(props: { children: JSX.Element | JSX.Element[] }) {
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ padding: 20, gap: 16 }}>{props.children}</View>
    </Scroll>
  );
}

export function Field(props: { label: string; note?: string; children: JSX.Element }) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ fontSize: 13, color: colors().sub }}>{props.label}</Text>
      {props.children}
      <If when={props.note}>{(note) => <Text style={{ fontSize: 12, color: colors().sub }}>{note()}</Text>}</If>
    </View>
  );
}

export interface TextFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  note?: string;
  placeholder?: string;
  autoFocus?: boolean;
  /** 多行，写几行高。 */
  lines?: number;
  /** 密码、密钥：显示成圆点。 */
  secret?: boolean;
  testID?: string;
  /** 拿到输入框，用来在光标处插字。 */
  handle?: (input: InputRef) => void;
}

export function TextField(props: TextFieldProps) {
  const lines = props.lines ?? 0;
  return (
    <Field label={props.label} note={props.note}>
      <Input
        ref={(node) => props.handle?.(node)}
        testID={props.testID}
        multiline={lines > 0}
        masked={props.secret}
        autoFocus={props.autoFocus}
        autoCorrect={false}
        autoCapitalize="none"
        accessibilityLabel={props.label}
        placeholder={props.placeholder}
        value={props.value}
        onChange={({ value }) => props.onChange(value)}
        style={{
          height: lines > 0 ? lines * 18 + 14 : 26, paddingVertical: lines > 0 ? 6 : 0, paddingHorizontal: 8, borderRadius: 6,
          borderWidth: 1, borderColor: colors().selected, fontSize: 13, color: colors().text, backgroundColor: colors().land,
          placeholderColor: colors().sub,
        }}
      />
    </Field>
  );
}

export function Choices<T extends string>(props: { label: string; value: T; options: { value: T; title: string }[]; onChange: (value: T) => void }) {
  let control: NativeComponentRef | undefined;
  if (mac) {
    return (
      <View
        role="combobox"
        accessibilityLabel={props.label}
        accessibilityValue={{ text: props.options.find((o) => o.value === props.value)?.title ?? "" }}
        onPress={() => control?.command("open")}
        style={{ alignSelf: "flex-start" }}
      >
        <NativeChoice
          ref={(node) => (control = node)}
          testID="choice"
          options={props.options.map((o): [string, string] => [o.value, o.title])}
          value={props.value}
          dark={look().dark}
          onChange={({ value }) => props.onChange(value as T)}
          style={{ minWidth: 60, minHeight: 20 }}
        />
      </View>
    );
  }
  return (
    <View role="radiogroup" accessibilityLabel={props.label} style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
      <Each of={props.options} key={(o) => o.value}>
        {(option) => (
          <View
            role="radio"
            accessibilityState={{ checked: props.value === option().value }}
            onPress={() => props.onChange(option().value)}
            style={{
              height: 28, paddingHorizontal: 12, borderRadius: 8, justifyContent: "center",
              backgroundColor: props.value === option().value ? colors().selected : "transparent",
            }}
          >
            <Text style={{ fontSize: 13, color: colors().text }}>{option().title}</Text>
          </View>
        )}
      </Each>
    </View>
  );
}

export function Toggle(props: { label: string; note?: string; /** 只要开关，字已经写在旁边了。 */ bare?: boolean; value: boolean; onChange: (on: boolean) => void }) {
  let control: NativeComponentRef | undefined;
  const change = async (on: boolean) => {
    await props.onChange(on);
    control?.command("settle"); // 没改成时回到原来的样子
  };
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
      <If when={!props.bare}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontSize: 13, color: colors().text }}>{props.label}</Text>
          <If when={props.note}>{(note) => <Text style={{ fontSize: 12, color: colors().sub }}>{note()}</Text>}</If>
        </View>
      </If>
      <If when={native()} else={
        <Switch
          checked={props.value}
          onChange={({ checked }) => props.onChange(checked)}
          accessibilityLabel={props.label}
          trackClass="w-10 h-6 p-0.5 rounded-full"
          trackStyle={{ backgroundColor: props.value ? look().accent : look().dark ? "#77777D" : "#8E8E93" }}
          thumbClass="size-5 rounded-full bg-white checked:translate-x-4"
        />
      }>
        <View role="switch" accessibilityLabel={props.label} accessibilityState={{ checked: props.value }} onPress={() => void change(!props.value)}>
          <NativeSwitch ref={(node) => (control = node)} on={props.value} dark={look().dark} onChange={({ on }) => void change(on)} style={{ minWidth: 36, minHeight: 20 }} />
        </View>
      </If>
    </View>
  );
}

export function Button(props: { title: string; /** 这一处最该点的。 */ primary?: boolean; onPress: () => void }) {
  return (
    <If when={native() && !props.primary} else={
      <View
        role="button"
        accessibilityLabel={props.title}
        onPress={props.onPress}
        hoverStyle={{ opacity: 0.86 }}
        activeStyle={{ opacity: 0.65 }}
        style={{ height: 26, paddingHorizontal: 12, borderRadius: 13, alignSelf: "flex-start", justifyContent: "center", backgroundColor: props.primary ? look().accent : colors().selected }}
      >
        <Text style={{ fontSize: 13, fontWeight: 500, color: props.primary ? inkOn(look().accent) : colors().text }}>{props.title}</Text>
      </View>
    }>
      <View role="button" accessibilityLabel={props.title} onPress={props.onPress} style={{ alignSelf: "flex-start" }}>
        <NativeButton title={props.title} dark={look().dark} onFire={props.onPress} style={{ minWidth: 40, minHeight: 20 }} />
      </View>
    </If>
  );
}
