// 概览里的“快捷键”：每个工具一行，键就在这里改。和快捷键页是同一份。
import { computed, keymap, signal, Text, View } from "nsh";
import { globalKeys, hotkeyOwner, hotkeyProblem, setHotkey } from "../hotkeys";
import { usedCount } from "../search";
import { pageColors } from "../state";
import { t } from "../text";
import { type Command, seen, type Tool, tools } from "../tools";
import { Button, Group, KeyField, Symbol } from "./parts";
import { Badge } from "./RowIcon";
import { alpha } from "../theme";

const MOST = 6;
const PER_TOOL = 3;

/** 有键或有新建议的工具：要处理的在前，然后是用得多的。 */
export const withKeys = computed(() => {
  const rank = (tool: Tool) => (seen(tool).some((c) => hotkeyProblem(c.id)) ? 2 : seen(tool).some((c) => c.suggested) ? 1 : 0);
  const uses = (tool: Tool) => seen(tool).reduce((sum, c) => sum + usedCount(c.id), 0);
  return tools()
    .filter((tool) => tool.enabled && !tool.problem && seen(tool).some((c) => c.hotkey || c.suggested))
    .sort((a, b) => rank(b) - rank(a) || uses(b) - uses(a))
    .slice(0, MOST);
});

export function KeyBoard(props: { all: (tool: string) => void }) {
  return (
    <Group colors={pageColors()}>
      <Each of={withKeys()} key={(tool) => tool.id}>{(tool) => <ToolKeys tool={tool()} all={() => props.all(tool().id)} />}</Each>
    </Group>
  );
}

function ToolKeys(props: { tool: Tool; all: () => void }) {
  const c = pageColors;
  const mine = () => seen(props.tool).filter((one) => one.hotkey || one.suggested);
  const weight = (one: Command) => (hotkeyProblem(one.id) ? 2 : one.suggested ? 1 : 0);
  const shown = () => [...mine()].sort((a, b) => weight(b) - weight(a) || usedCount(b.id) - usedCount(a.id)).slice(0, PER_TOOL);
  const rest = () => mine().length - shown().length;
  return (
    <View style={{ marginLeft: 14, paddingRight: 14, paddingVertical: 10, gap: 12, flexDirection: "row", borderBottomWidth: 1, borderColor: alpha(c().text, 0.08) }}>
      <View style={{ width: 168, height: 26, gap: 10, flexDirection: "row", alignItems: "center" }}>
        <Badge size={24} color={props.tool} icon={props.tool.commands[0]?.icon} />
        <Text style={{ flex: 1, fontSize: 13, fontWeight: 600, numberOfLines: 1, color: c().text }}>{props.tool.name}</Text>
      </View>
      <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", columnGap: 18, rowGap: 8 }}>
        <Each of={shown()} key={(one) => one.id}>{(one) => <OneKey command={one()} />}</Each>
        <If when={rest() > 0}>
          <View style={{ height: 26, justifyContent: "center" }}><Button colors={c()} title={t("overview.moreKeys", { count: rest() })} label={t("overview.moreKeysOf", { count: rest(), name: props.tool.name })} onPress={props.all} /></View>
        </If>
      </View>
    </View>
  );
}

function OneKey(props: { command: Command }) {
  const c = pageColors;
  const bare = signal(false);
  const id = () => props.command.id;
  const record = (keys: string) => {
    const works = !keys || globalKeys(keys);
    bare.set(!works);
    if (works) setHotkey(id(), keys);
  };
  const wrong = () => (bare() ? t("hotkey.bare") : hotkeyProblem(id()));
  return (
    <View style={{ gap: 4 }}>
      <View style={{ minHeight: 26, gap: 7, flexDirection: "row", alignItems: "center" }}>
        <Text style={{ maxWidth: 150, fontSize: 12, numberOfLines: 1, color: c().sub }}>{props.command.title}</Text>
        <View style={{ width: 116 }}><KeyField colors={c()} label={t("card.hotkey", { name: props.command.title })} value={props.command.hotkey ?? ""} onChange={record} /></View>
        <If when={props.command.hotkey}>
          <View role="button" accessibilityLabel={t("hotkey.clear", { name: props.command.title })} onPress={() => record("")} hoverStyle={{ backgroundColor: c().selected }} style={{ width: 22, height: 22, marginLeft: -4, borderRadius: 11, alignItems: "center", justifyContent: "center" }}>
            <Symbol name="xmark" size={9} color={c().sub} or="×" />
          </View>
        </If>
        <If when={!bare() && props.command.hotkey ? hotkeyOwner(id()) : undefined}>
          {(from) => <Button colors={c()} title={t("hotkey.take")} label={`${t("hotkey.take")}，${props.command.title}`} onPress={() => setHotkey(from(), "")} />}
        </If>
      </View>
      <If when={wrong()}><Text accessibilityLiveRegion="polite" style={{ fontSize: 12, color: c().text }}>{wrong()!}</Text></If>
      <If when={props.command.suggested}>
        {(keys) => (
          <View style={{ gap: 6, flexDirection: "row", alignItems: "center" }}>
            <Text style={{ fontSize: 12, color: c().text }}>{t("hotkey.suggested", { keys: keymap.label(keys()) })}</Text>
            <Button colors={c()} title={t("hotkey.accept")} label={`${t("hotkey.accept")}，${props.command.title}`} onPress={() => setHotkey(id(), keys())} />
            <Button colors={c()} title={t("hotkey.dismiss")} label={`${t("hotkey.dismiss")}，${props.command.title}`} onPress={() => setHotkey(id(), props.command.hotkey ?? "")} />
          </View>
        )}
      </If>
    </View>
  );
}
