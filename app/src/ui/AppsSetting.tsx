// 选几个应用：列出已选的，点一下拿掉；打字找，点一下加上。
import { Search, Shell } from "atlas-native";
import { computed, Image, resource, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import { colors } from "../state";

const SHOWN = 5;

export function AppsSetting(props: { label: string; value: string[]; onChange: (ids: string[]) => void }) {
  const text = signal("");
  const found = computed(() => {
    const wanted = text().trim();
    if (!wanted) return [];
    const apps = Search.find(wanted, 20).filter((hit) => hit.kind === "app").slice(0, SHOWN);
    const all = apps.map((hit) => ({ title: hit.title, id: Shell.appId(hit.path) ?? "" }));
    return all.filter((app) => app.id && !props.value.includes(app.id));
  });
  return (
    <View style={{ width: 340, gap: 4 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
        <Each of={props.value} key={(id) => id}>{(id) => <Chip id={id()} remove={() => props.onChange(props.value.filter((x) => x !== id()))} />}</Each>
      </View>
      <Input
        autoCorrect={false}
        accessibilityLabel={t("apps.find", { name: props.label })}
        placeholder={t("apps.add")}
        value={text()}
        onChange={({ value }) => text.set(value)}
        style={{ height: 28, paddingHorizontal: 10, borderRadius: 8, fontSize: 13, color: colors().text, backgroundColor: colors().shore, placeholderColor: colors().sub }}
      />
      <Each of={found()} key={(app) => app.id}>
        {(app) => (
          <View
            role="button"
            onPress={() => {
              props.onChange([...props.value, app().id]);
              text.set("");
            }}
            style={{ height: 28, paddingHorizontal: 10, borderRadius: 8, justifyContent: "center" }}
          >
            <Text style={{ fontSize: 13, color: colors().text }}>{app().title}</Text>
          </View>
        )}
      </Each>
    </View>
  );
}

function Chip(props: { id: string; remove: () => void }) {
  // 没装的应用只有编号
  const app = resource(() => props.id, (id) => Shell.appOf(id));
  return (
    <View
      role="button"
      accessibilityLabel={t("apps.remove", { name: app()?.[0] ?? props.id })}
      onPress={props.remove}
      style={{ height: 28, paddingHorizontal: 8, gap: 6, borderRadius: 8, flexDirection: "row", alignItems: "center", backgroundColor: colors().selected }}
    >
      <If when={app()?.[1]}>{(icon) => <Image src={icon()} style={{ width: 18, height: 18 }} />}</If>
      <Text style={{ fontSize: 13, color: colors().text }}>{`${app()?.[0] ?? props.id}  ×`}</Text>
    </View>
  );
}
