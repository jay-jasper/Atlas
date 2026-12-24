// 表单用的控件，样子跟着 Atlas 的主题。
import { type InputRef, type JSX, Scroll, Text, View } from "nsh";
import { Input, Switch } from "nsh/base";
import { colors } from "./host";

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
        autoFocus={props.autoFocus}
        autoCorrect={false}
        autoCapitalize="none"
        accessibilityLabel={props.label}
        placeholder={props.placeholder}
        value={props.value}
        onChange={({ value }) => props.onChange(value)}
        style={{
          height: lines > 0 ? lines * 20 + 16 : 34, paddingVertical: lines > 0 ? 8 : 0, paddingHorizontal: 10, borderRadius: 8,
          borderWidth: 1, borderColor: colors().selected, fontSize: 15, color: colors().text, backgroundColor: colors().panel,
          placeholderColor: colors().sub,
        }}
      />
    </Field>
  );
}

export function Choices<T extends string>(props: { label: string; value: T; options: { value: T; title: string }[]; onChange: (value: T) => void }) {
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

export function Toggle(props: { label: string; note?: string; value: boolean; onChange: (on: boolean) => void }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ fontSize: 13, color: colors().text }}>{props.label}</Text>
        <If when={props.note}>{(note) => <Text style={{ fontSize: 12, color: colors().sub }}>{note()}</Text>}</If>
      </View>
      <Switch checked={props.value} onChange={({ checked }) => props.onChange(checked)} accessibilityLabel={props.label} />
    </View>
  );
}

export function Button(props: { title: string; onPress: () => void }) {
  return (
    <View
      role="button"
      onPress={props.onPress}
      style={{ height: 30, paddingHorizontal: 14, borderRadius: 8, alignSelf: "flex-start", justifyContent: "center", backgroundColor: colors().selected }}
    >
      <Text style={{ fontSize: 13, color: colors().text }}>{props.title}</Text>
    </View>
  );
}
