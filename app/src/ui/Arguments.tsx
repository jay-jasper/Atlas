// 搜索框右边的几格：选中一条要填东西的命令，按 Tab 走过去填，回车就跑。
import { signal, View } from "nsh";
import { Input } from "nsh/base";
import { colors } from "../state";
import type { Argument } from "../tools";
import { Choice, fieldStyle } from "./parts";

export function Arguments(props: { of: Argument[]; values: Record<string, string>; onChange: (id: string, value: string) => void; onFocus: (on: boolean) => void }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <Each of={props.of} key={(one) => one.id}>
        {(one) => {
          const focused = signal(false);
          const focus = (on: boolean) => {
            focused.set(on);
            props.onFocus(on);
          };
          return (
            <If
              when={one().options.length}
              else={
                <Input
                  testID={`argument-${one().id}`}
                  masked={one().secret}
                  autoCorrect={false}
                  autoCapitalize="none"
                  submitBehavior="submit"
                  accessibilityLabel={one().title}
                  placeholder={one().title}
                  value={props.values[one().id] ?? ""}
                  onChange={({ value }) => props.onChange(one().id, value)}
                  onFocus={() => focus(true)}
                  onBlur={() => focus(false)}
                  style={{ ...fieldStyle(colors(), focused()), height: 28, width: props.of.length === 1 ? 240 : 140, placeholderColor: colors().sub }}
                />
              }
            >
              <Choice colors={colors()} label={one().title} value={props.values[one().id] ?? one().options[0]!.value} options={one().options} onChange={(value) => props.onChange(one().id, value)} />
            </If>
          );
        }}
      </Each>
    </View>
  );
}
