// 快捷键页：每个工具一行，点开是它的命令，都能在这里设别名和快捷键。
import { computed, screenReaderEnabled, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { hotkeyProblem } from "../hotkeys";
import { pageColors } from "../state";
import { t } from "../text";
import { alpha } from "../theme";
import { aliasOf, type Command, seen, type Tool, tools } from "../tools";
import { COLUMNS, HotkeyLine } from "./HotkeyLine";
import { Choice, Empty, fieldStyle, Group, Keys, Symbol } from "./parts";
import { Badge } from "./RowIcon";
import { OpenKey } from "./Settings";

type Filter = "all" | "set" | "wrong";
const isSet = (c: Command) => Boolean(c.hotkey || aliasOf(c.id));

/** 点开了的工具。从概览点“还有几个”过来时，先点开那一个。 */
const open = signal<string[]>([]);
export const unfold = (tool: string) => open.update((now) => (now.includes(tool) ? now : [...now, tool]));

export function Shortcuts() {
  const text = signal("");
  const filter = signal<Filter>("all");
  const wanted = () => text().trim().toLowerCase();
  const all = computed(() => tools().filter((tool) => tool.enabled && !tool.problem).map((tool) => ({ tool, lines: seen(tool) })).filter((g) => g.lines.length));
  const count = (fits: (c: Command) => unknown) => all().reduce((sum, g) => sum + g.lines.filter(fits).length, 0);
  const groups = () =>
    all().flatMap(({ tool, lines }) => {
      const fits = lines.filter((c) => {
        if (filter() === "set" && !isSet(c)) return false;
        if (filter() === "wrong" && !hotkeyProblem(c.id)) return false;
        return !wanted() || [tool.name, c.title, aliasOf(c.id)].some((word) => word.toLowerCase().includes(wanted()));
      });
      return fits.length ? [{ tool, lines: fits }] : [];
    });
  /** 在找东西的时候都摊开。 */
  const shown = (id: string) => Boolean(wanted()) || filter() !== "all" || open().includes(id);
  const toggle = (id: string) => open.update((now) => (now.includes(id) ? now.filter((one) => one !== id) : [...now, id]));
  return (
    <>
      <Group colors={pageColors()}><OpenKey /></Group>
      <If when={screenReaderEnabled() && count((c) => c.hotkey?.startsWith("ctrl+alt+"))}>
        <Text style={{ fontSize: 13, color: pageColors().text }}>{t("shortcut.voiceOver")}</Text>
      </If>
      <View style={{ gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Text role="header" style={{ flex: 1, fontSize: 15, fontWeight: 600, color: pageColors().text }}>{t("shortcut.tools")}</Text>
          <Choice
            colors={pageColors()}
            label={t("tools.show")}
            value={filter()}
            options={[{ value: "all", title: t("shortcut.every") }, { value: "set", title: t("shortcut.set", { count: count(isSet) }) }, { value: "wrong", title: t("shortcut.wrong", { count: count((c) => hotkeyProblem(c.id)) }) }]}
            onChange={(next) => filter.set(next)}
          />
          <Input
            autoCorrect={false}
            accessibilityLabel={t("shortcut.find")}
            placeholder={t("shortcut.find")}
            value={text()}
            onChange={({ value }) => text.set(value)}
            style={{ ...fieldStyle(pageColors()), width: 180, height: 30, borderRadius: 15, paddingHorizontal: 13, borderWidth: 0, backgroundColor: pageColors().selected, placeholderColor: pageColors().sub }}
          />
        </View>
        <If when={groups().length} else={
          <Empty colors={pageColors()} symbol="command" title={t(wanted() ? "shortcut.noMatch" : filter() === "wrong" ? "shortcut.noneWrong" : "shortcut.none")} note={filter() === "wrong" ? undefined : t("shortcut.noneNote")} />
        }>
          <Head />
          <View style={{ gap: 8 }}>
            <Each of={groups()} key={(g) => g.tool.id}>
              {(group) => (
                <Group colors={pageColors()}>
                  <If when={!alone(group().tool)} else={
                    <HotkeyLine command={group().lines[0]!} title={group().tool.name} icon={<Badge size={24} color={group().tool} icon={group().tool.commands[0]?.icon} />} colors={pageColors()} />
                  }>
                  <ToolRow tool={group().tool} lines={group().lines} open={shown(group().tool.id)} press={() => toggle(group().tool.id)} />
                  <If when={shown(group().tool.id)}>
                    <Each of={group().lines} key={(c) => c.id}>{(command) => <View style={{ paddingLeft: 20 }}><HotkeyLine command={command()} colors={pageColors()} /></View>}</Each>
                  </If>
                  </If>
                </Group>
              )}
            </Each>
          </View>
        </If>
      </View>
    </>
  );
}

/** 只有一条命令的，不用点开，一行就设完。 */
const alone = (tool: Tool) => seen(tool).length === 1;

/** 表头，和下面的两列对齐。 */
function Head() {
  const word = (text: string, width?: number) => <Text style={{ ...(width ? { width } : { flex: 1 }), fontSize: 11, fontWeight: 600, color: pageColors().sub }}>{text}</Text>;
  return (
    <View style={{ paddingHorizontal: 14, gap: 12, flexDirection: "row" }}>
      {word(t("shortcut.name"))}
      {word(t("alias.title"), COLUMNS.alias)}
      {word(t("main.shortcuts"), COLUMNS.keys + 4 + COLUMNS.clear)}
    </View>
  );
}

function ToolRow(props: { tool: Tool; lines: Command[]; open: boolean; press: () => void }) {
  const c = pageColors;
  /** 收着的时候，右边先列出设过的键。 */
  const keys = () => (props.open ? [] : props.lines.flatMap((one) => (one.hotkey ? [one.hotkey] : [])).slice(0, 3));
  const wrong = () => props.lines.some((one) => hotkeyProblem(one.id));
  return (
    <View
      role="button"
      accessibilityLabel={props.tool.name}
      accessibilityState={{ expanded: props.open }}
      onPress={props.press}
      hoverStyle={{ backgroundColor: alpha(c().text, 0.04) }}
      style={{ height: 46, paddingHorizontal: 14, gap: 10, flexDirection: "row", alignItems: "center", borderBottomWidth: 1, borderColor: alpha(c().text, 0.1) }}
    >
      <View style={{ width: 10, alignItems: "center" }}><Symbol name={props.open ? "chevron.down" : "chevron.right"} size={9} color={c().sub} or={props.open ? "⌄" : "›"} /></View>
      <Badge size={24} color={props.tool} icon={props.tool.commands[0]?.icon} />
      <Text style={{ flex: 1, fontSize: 13, fontWeight: 600, numberOfLines: 1, color: c().text }}>{props.tool.name}</Text>
      <If when={wrong()}><Text style={{ fontSize: 12, fontWeight: 600, color: c().text }}>{t("tools.wrong")}</Text></If>
      <Each of={keys()} key="index">{(one) => <Keys colors={c()} keys={one()} />}</Each>
      <Text style={{ fontSize: 12, color: c().sub }}>{t("home.commands", { count: props.lines.length })}</Text>
    </View>
  );
}
