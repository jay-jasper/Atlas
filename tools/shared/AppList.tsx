// "在这些应用里停用"：一串应用，能加能删。
import { Button, Choices, colors, Field, say } from "atlas-sdk";
import { Image, signal, Text, View } from "nsh";
import { appName, apps } from "./apps";

export function AppList(props: { program: string; label: string; value: string[]; onChange: (ids: string[]) => void }) {
  const adding = signal(false);
  const rest = () => apps(props.program).filter((app) => !props.value.includes(app.id));
  return (
    <Field label={props.label}>
      <View style={{ gap: 6 }}>
        <Each of={props.value}>
          {(id) => (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, height: 28 }}>
              <If when={apps(props.program).find((app) => app.id === id())?.icon}>{(icon) => <Image src={icon()} style={{ width: 20, height: 20 }} />}</If>
              <Text style={{ flex: 1, fontSize: 13, color: colors().text }}>{appName(props.program, id())}</Text>
              <Button title={say("去掉", "Remove")} onPress={() => props.onChange(props.value.filter((x) => x !== id()))} />
            </View>
          )}
        </Each>
        <If when={adding()} else={<Button title={say("加一个应用", "Add an app")} onPress={() => adding.set(true)} />}>
          <Choices
            label={props.label}
            value=""
            options={[{ value: "", title: say("选一个应用", "Choose an app") }, ...rest().map((app) => ({ value: app.id, title: app.name }))]}
            onChange={(id) => {
              adding.set(false);
              if (id) props.onChange([...props.value, id]);
            }}
          />
        </If>
      </View>
    </Field>
  );
}
