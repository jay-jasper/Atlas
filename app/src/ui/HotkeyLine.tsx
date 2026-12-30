// 一条命令的别名和快捷键。工具卡和快捷键页都用。
import { type JSX, keymap, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "../text";
import { globalKeys, hotkeyOwner, hotkeyProblem, setHotkey } from "../hotkeys";
import { alpha, type Colors } from "../theme";
import { aliasOf, type Command, setAlias } from "../tools";
import { Button, fieldStyle, KeyField, Line, Symbol } from "./parts";

/** 两列各多宽，快捷键页的表头也照它。 */
export const COLUMNS = { alias: 96, keys: 122, clear: 24 };

export function HotkeyLine(props: { command: Pick<Command, "id" | "title" | "hotkey" | "suggested">; colors: Colors; title?: string; icon?: JSX.Element; children?: JSX.Element }) {
  const bare = signal(false);
  const naming = signal(false);
  const id = () => props.command.id;
  const record = (keys: string) => {
    const works = !keys || globalKeys(keys);
    bare.set(!works);
    if (works) setHotkey(id(), keys);
  };
  /** 把这个键从原来那条命令拿过来。 */
  const takeOver = (from: string) => setHotkey(from, "");
  return (
    <>
    <Line colors={props.colors} icon={props.icon} title={props.title ?? props.command.title} note={bare() ? t("hotkey.bare") : hotkeyProblem(id())}>
      <If when={!bare() && props.command.hotkey ? hotkeyOwner(id()) : undefined}>
        {(from) => <Button colors={props.colors} title={t("hotkey.take")} label={`${t("hotkey.take")}，${props.command.title}`} onPress={() => takeOver(from())} />}
      </If>
      {props.children}
      <Input
        autoCorrect={false}
        accessibilityLabel={t("alias.of", { name: props.command.title })}
        placeholder={t("alias.add")}
        value={aliasOf(id())}
        onChange={({ value }) => setAlias(id(), value)}
        onFocus={() => naming.set(true)}
        onBlur={() => naming.set(false)}
        style={{ ...fieldStyle(props.colors, naming()), width: COLUMNS.alias, placeholderColor: props.colors.sub, ...(naming() || aliasOf(id()) ? {} : { borderColor: "transparent", backgroundColor: "transparent" }) }}
      />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <View style={{ width: COLUMNS.keys }}>
          <KeyField colors={props.colors} label={t("card.hotkey", { name: props.command.title })} value={props.command.hotkey ?? ""} onChange={record} />
        </View>
        <View style={{ width: COLUMNS.clear, height: 24 }}>
          <If when={props.command.hotkey}>
            <View role="button" accessibilityLabel={t("hotkey.clear", { name: props.command.title })} onPress={() => record("")} hoverStyle={{ backgroundColor: props.colors.selected }} style={{ width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center" }}>
              <Symbol name="xmark" size={9} color={props.colors.sub} or="×" />
            </View>
          </If>
        </View>
      </View>
    </Line>
    <If when={props.command.suggested}>
      {(keys) => (
        <View style={{ marginLeft: 14, paddingRight: 14, paddingTop: 7, paddingBottom: 10, gap: 8, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", borderBottomWidth: 1, borderColor: alpha(props.colors.text, 0.1) }}>
          <Text style={{ fontSize: 12, color: props.colors.sub }}>{t("hotkey.suggested", { keys: keymap.label(keys()) })}</Text>
          <Button colors={props.colors} title={t("hotkey.dismiss")} label={`${t("hotkey.dismiss")}，${props.command.title}`} onPress={() => setHotkey(id(), props.command.hotkey ?? "")} />
          <Button colors={props.colors} title={t("hotkey.accept")} label={`${t("hotkey.accept")}，${props.command.title}`} onPress={() => setHotkey(id(), keys())} />
        </View>
      )}
    </If>
    </>
  );
}
