// `⌘K` 里就地改的：快捷键、别名。改完马上生效，不用去设置里找。
import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { chainOf } from "../chains";
import { globalKeys, hotkeyProblem, setHotkey } from "../hotkeys";
import { Skinned } from "../state";
import { t } from "../text";
import { thingOf } from "../things";
import { aliasOf, commands, setAlias } from "../tools";
import { Button, fieldStyle, KeyField } from "./parts";

const keysOf = (id: string) => chainOf(id)?.hotkey ?? commands().get(id)?.hotkey ?? thingOf(id)?.hotkey ?? "";

export function KeyEdit(props: { id: string; name: string; /** 改之前先记住它，应用和文件才要。 */ keep?: () => void; done: () => void }) {
  const skin = Skinned();
  const colors = () => skin().colors;
  const bare = signal(false);
  const record = (keys: string) => {
    const works = !keys || globalKeys(keys);
    bare.set(!works);
    if (!works) return;
    props.keep?.();
    setHotkey(props.id, keys);
  };
  const note = () => (bare() ? t("hotkey.bare") : (hotkeyProblem(props.id) ?? t("quick.keys")));
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View style={{ flex: 1 }}><KeyField now colors={colors()} label={t("card.hotkey", { name: props.name })} value={keysOf(props.id)} onChange={record} /></View>
        <If when={keysOf(props.id)}><Button colors={colors()} title={t("quick.clear")} label={t("hotkey.clear", { name: props.name })} onPress={() => record("")} /></If>
        <Button colors={colors()} title={t("home.done")} onPress={props.done} />
      </View>
      <Text accessibilityLiveRegion="polite" style={{ fontSize: 12, color: colors().sub }}>{note()}</Text>
    </View>
  );
}

export function AliasEdit(props: { id: string; name: string; /** 改之前先记住它，应用和文件才要。 */ keep?: () => void; done: () => void }) {
  const skin = Skinned();
  const colors = () => skin().colors;
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Input
          testID="quick-alias"
          autoFocus
          autoCorrect={false}
          autoCapitalize="none"
          submitBehavior="submit"
          accessibilityLabel={t("alias.of", { name: props.name })}
          placeholder={t("alias.add")}
          value={aliasOf(props.id)}
          onChange={({ value }) => { props.keep?.(); setAlias(props.id, value); }}
          style={{ ...fieldStyle(colors()), flex: 1, placeholderColor: colors().sub }}
        />
        <Button colors={colors()} title={t("home.done")} onPress={props.done} />
      </View>
      <Text style={{ fontSize: 12, color: colors().sub }}>{t("quick.alias")}</Text>
    </View>
  );
}
