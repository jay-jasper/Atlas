// 快捷键页：每个工具一行，点开是它的命令，都能在这里设别名和快捷键。
import { Search } from "atlas-native";
import { computed, screenReaderEnabled, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { chainId, chains } from "../chains";
import { isSetting } from "../find";
import { hotkeyProblem, keyOffers, setHotkey } from "../hotkeys";
import { pref, setPref, withOne } from "../prefs";
import { pageColors } from "../state";
import { t } from "../text";
import { dropThing, keepThing, things } from "../things";
import { alpha } from "../theme";
import { aliasOf, type Command, iconOf, isOnHome, rowOf, seen, setAlias, type Tool, tools } from "../tools";
import type { Row } from "../search";
import { COLUMNS, HotkeyLine } from "./HotkeyLine";
import { KINDS } from "./Launcher";
import { Button, Choice, Empty, fieldStyle, Group, Keys, Line, Symbol } from "./parts";
import { PrefToggle } from "./Pref";
import { Badge, RowIcon } from "./RowIcon";
import { OpenKey } from "./Settings";

type Filter = "all" | "set" | "wrong";
const isSet = (c: Command) => Boolean(c.hotkey || aliasOf(c.id));

/** 点开了的工具。有新建议的本来就开着。 */
const open = signal<string[]>([]);
const news = (tool: string) => tools().some((one) => one.id === tool && seen(one).some((c) => c.suggested));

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
  const shown = (id: string) => Boolean(wanted()) || filter() !== "all" || open().includes(id) !== news(id);
  const toggle = (id: string) => open.update((now) => (now.includes(id) ? now.filter((one) => one !== id) : [...now, id]));
  return (
    <>
      <Group colors={pageColors()}><OpenKey /><PrefToggle name="offerKeys" note={t(pref("learn") ? "pref.offerKeysNote" : "pref.offerKeysOff")} /></Group>
      <Offers />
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
                    <HotkeyLine command={group().lines[0]!} title={group().tool.name} icon={<Badge size={24} color={group().tool} />} colors={pageColors()} />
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
      <Others />
    </>
  );
}

/** 用得多、还没有键的几条。点了才生效，说了不用的不再提。 */
function Offers() {
  const c = pageColors;
  const all = computed(keyOffers);
  return (
    <If when={all().length}>
      <View style={{ gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Text role="header" style={{ flex: 1, fontSize: 15, fontWeight: 600, color: c().text }}>{t("offer.title")}</Text>
          <If when={all().length > 1}><Button colors={c()} title={t("offer.all")} onPress={() => { for (const one of all()) setHotkey(one.command.id, one.keys); }} /></If>
        </View>
        <Group colors={c()}>
          <Each of={all()} key={(one) => one.command.id}>
            {(one) => (
              <Line colors={c()} icon={<Badge size={24} color={one().command.tool} icon={iconOf(one().command)} />} title={one().command.title} note={t("offer.used", { count: one().count })}>
                <Keys colors={c()} keys={one().keys} />
                <Button colors={c()} title={t("offer.no")} label={`${t("offer.no")}，${one().command.title}`} onPress={() => setPref("noKeys", withOne(pref("noKeys"), one().command.id))} />
                <Button colors={c()} title={t("offer.use")} label={`${t("offer.use")}，${one().command.title}`} onPress={() => setHotkey(one().command.id, one().keys)} />
              </Line>
            )}
          </Each>
        </Group>
      </View>
    </If>
  );
}

/** 工具命令以外的：应用、文件、设置，和连着做的。搜一个就能加，文件在搜索框里按 ⌘K 加。 */
function Others() {
  const c = pageColors;
  const text = signal("");
  const known = () => [...chains().filter((one) => one.steps.length).map(chainId), ...things().map((one) => one.id)];
  const keyOf = (id: string) => chains().find((one) => chainId(one) === id)?.hotkey ?? things().find((one) => one.id === id)?.hotkey;
  const found = computed((): Row[] =>
    !text().trim() ? [] : Search.find(text().trim(), 30)
      .flatMap((hit): Row[] => (known().includes(hit.id) ? [] : hit.kind === "app" ? [{ id: hit.id, kind: "app", title: hit.title, value: hit.path }] : hit.kind === "system" ? [{ id: hit.id, kind: "system", title: hit.title, value: hit.id }] : isSetting(hit.id) ? [{ id: hit.id, kind: "setting", title: hit.title, value: "" }] : []))
      .slice(0, 6),
  );
  /** 首页上还摆着的只去掉键和别名。 */
  const drop = (id: string) => {
    setHotkey(id, "");
    setAlias(id, "");
    if (!isOnHome(id)) dropThing(id);
  };
  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text role="header" style={{ fontSize: 15, fontWeight: 600, color: c().text }}>{t("shortcut.others")}</Text>
          <Text style={{ fontSize: 12, color: c().sub }}>{t("shortcut.othersNote")}</Text>
        </View>
        <Input
          testID="others"
          autoCorrect={false}
          accessibilityLabel={t("shortcut.othersFind")}
          placeholder={t("shortcut.othersFind")}
          value={text()}
          onChange={({ value }) => text.set(value)}
          style={{ ...fieldStyle(c()), width: 180, height: 30, borderRadius: 15, paddingHorizontal: 13, borderWidth: 0, backgroundColor: c().selected, placeholderColor: c().sub }}
        />
      </View>
      <If when={found().length || known().length || text().trim()}>
        <Group colors={c()}>
          <Each of={found()} key={(row) => row.id}>
            {(row) => (
              <Line colors={c()} icon={<RowIcon row={row()} size={24} />} title={row().title} note={t(KINDS[row().kind as keyof typeof KINDS])}>
                <Button colors={c()} title={t("chains.addThis")} label={`${t("chains.addThis")}，${row().title}`} onPress={() => { keepThing(row()); text.set(""); }} />
              </Line>
            )}
          </Each>
          <If when={text().trim() && !found().length}><Line colors={c()} title={t("search.none", { text: text().trim() })} /></If>
          <If when={!text().trim()}>
            <Each of={known()} key={(id) => id}>
              {(id) => (
                <If when={rowOf(id())}>
                  {(row) => (
                    <HotkeyLine colors={c()} icon={<RowIcon row={row()} size={24} />} command={{ id: id(), title: row().title, hotkey: keyOf(id()) }}>
                      <If when={row().kind !== "chain"}><Button colors={c()} title={t("launcher.remove")} label={t("shortcut.drop", { name: row().title })} onPress={() => drop(id())} /></If>
                    </HotkeyLine>
                  )}
                </If>
              )}
            </Each>
          </If>
        </Group>
      </If>
    </View>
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
      <Badge size={24} color={props.tool} />
      <Text style={{ flex: 1, fontSize: 13, fontWeight: 600, numberOfLines: 1, color: c().text }}>{props.tool.name}</Text>
      <If when={wrong()}><Text style={{ fontSize: 12, fontWeight: 600, color: c().text }}>{t("tools.wrong")}</Text></If>
      <Each of={keys()} key="index">{(one) => <Keys colors={c()} keys={one()} />}</Each>
      <Text style={{ fontSize: 12, color: c().sub }}>{t("home.commands", { count: props.lines.length })}</Text>
    </View>
  );
}
