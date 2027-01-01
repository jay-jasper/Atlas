// 菜单栏图标页：Atlas 自己的放不放、点开有什么；每个工具的图标；别的应用的图标，在这里点开、配快捷键。
import { Search, Shell } from "atlas-native";
import { computed, Image, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { barsOf, barTools, inBar, showInBar } from "../bar";
import { type Findable, type Page, PAGE_IDS } from "../find";
import { movedTo, pref, setPref, without, withOne } from "../prefs";
import type { Row } from "../search";
import { inMenuBar, showInMenuBar } from "../settings";
import { pageColors } from "../state";
import { t } from "../text";
import { dropThing, keepThing, thingOf, things } from "../things";
import { commands, isOnHome, rowOf, setAlias } from "../tools";
import { loadTrays, openTray, pressTray, type TrayIcon, trayId, trayOf, trays, traysTrouble, trayTitle, trayTrouble } from "../trays";
import { setHotkey } from "../hotkeys";
import { openGuide } from "./AccessibilityGuide";
import { HotkeyLine } from "./HotkeyLine";
import { Placed } from "./Launcher";
import { BLOCKS, quickRows, rowFor, shownRows } from "./MenuBar";
import { Button, Choice, fieldStyle, Line, Toggle } from "./parts";
import { Badge, RowIcon } from "./RowIcon";
import { Section } from "./Settings";
import { notify } from "./Toast";

export function Bars() {
  return (
    <>
      <Own />
      <Tools />
      <Others />
    </>
  );
}

const field = () => ({ ...fieldStyle(pageColors()), width: 200, height: 30, borderRadius: 15, paddingHorizontal: 13, borderWidth: 0, backgroundColor: pageColors().selected, placeholderColor: pageColors().sub });

/** Atlas 自己的图标，和点开的小窗里有什么。 */
function Own() {
  const c = pageColors;
  const shows = () => pref("barShows");
  /** 还能加哪几行：没列出来的。`general` 就是“设置”。 */
  const more = () => [...["main", "store", "settings", "quit"], ...PAGE_IDS.filter((id) => !["overview", "store", "general"].includes(id))].filter((id) => !shows().includes(id));
  const move = (id: string, to: number) => setPref("barShows", [...shows().filter((one) => BLOCKS.includes(one)), ...movedTo(shownRows(), id, to)]);
  return (
    <>
      <Section>
        <Line colors={c()} find="settings.menuBar" title={t("settings.menuBar")} note={t("settings.menuBarNote")}>
          <Toggle label={t("settings.menuBar")} on={inMenuBar()} onChange={showInMenuBar} />
        </Line>
      </Section>
      <If when={inMenuBar()}>
        <Section title={t("pref.barShows")}>
          <Each of={BLOCKS} key={(id) => id}>
            {(id) => (
              <Line colors={c()} title={t(`bar.block.${id() as "search"}`)}>
                <Toggle label={t(`bar.block.${id() as "search"}`)} on={shows().includes(id())} onChange={(on) => setPref("barShows", on ? [id(), ...shows()] : without(shows(), id()))} />
              </Line>
            )}
          </Each>
          <Each of={shownRows()} key={(id) => id}>
            {(id, i) => (
              <Placed symbol={rowFor(id())!.symbol} title={rowFor(id())!.title} at={i()} last={shownRows().length - 1} move={(to) => move(id(), to)}>
                <Button colors={c()} title={t("launcher.remove")} label={t("home.remove", { name: rowFor(id())!.title })} onPress={() => setPref("barShows", without(shows(), id()))} />
              </Placed>
            )}
          </Each>
          <If when={more().length}>
            <Line colors={c()} title={t("bar.addRow")}>
              <Choice colors={c()} label={t("bar.addRow")} value="" options={[{ value: "", title: t("bar.pick") }, ...more().map((id) => ({ value: id, title: rowFor(id)!.title }))]} onChange={(id) => id && setPref("barShows", [...shows(), id])} />
            </Line>
          </If>
        </Section>
        <If when={shows().includes("quick")}><Quick /></If>
      </If>
    </>
  );
}

/** 小窗里的常用命令。没挑过跟着首页，挑了就照挑的。 */
function Quick() {
  const c = pageColors;
  const text = signal("");
  const own = () => pref("barQuick");
  const ids = () => quickRows().map((row) => row.id);
  const found = computed((): Row[] =>
    !text().trim() ? [] : Search.find(text().trim(), 30)
      .flatMap((hit): Row[] => (ids().includes(hit.id) ? [] : hit.kind === "app" ? [{ id: hit.id, kind: "app", title: hit.title, value: hit.path }] : [rowOf(hit.id)].filter((row) => row !== undefined)))
      .slice(0, 6),
  );
  const add = (row: Row) => {
    keepThing(row);
    setPref("barQuick", withOne(ids(), row.id));
    text.set("");
  };
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: c().text }}>{t("pref.barQuick")}</Text>
          <Text style={{ fontSize: 12, color: c().sub }}>{t(own().length ? "bar.quickOwn" : "bar.quickHome")}</Text>
        </View>
        <If when={own().length}><Button colors={c()} title={t("bar.follow")} onPress={() => setPref("barQuick", [])} /></If>
        <Input testID="quick" autoCorrect={false} accessibilityLabel={t("bar.find")} placeholder={t("bar.find")} value={text()} onChange={({ value }) => text.set(value)} style={field()} />
      </View>
      <Section>
        <Each of={found()} key={(row) => row.id}>
          {(row) => <Line colors={c()} icon={<Picture row={row()} />} title={row().title}><Button colors={c()} title={t("chains.addThis")} label={`${t("chains.addThis")}，${row().title}`} onPress={() => add(row())} /></Line>}
        </Each>
        <If when={text().trim() && !found().length}><Line colors={c()} title={t("search.none", { text: text().trim() })} /></If>
        <If when={!text().trim()}>
          <Each of={quickRows()} key={(row) => row.id}>
            {(row, i) => (
              <Placed picture={<Picture row={row()} />} title={row().title} at={i()} last={quickRows().length - 1} move={(to) => setPref("barQuick", movedTo(ids(), row().id, to))}>
                <Button colors={c()} title={t("launcher.remove")} label={t("home.remove", { name: row().title })} onPress={() => setPref("barQuick", without(ids(), row().id))} />
              </Placed>
            )}
          </Each>
        </If>
      </Section>
    </View>
  );
}
const Picture = (props: { row: Row }) => (
  <If when={commands().get(props.row.id)} else={<RowIcon row={props.row} size={24} />}>{(one) => <Badge size={24} color={one().tool} icon={one().icon} />}</If>
);

/** 工具的图标，一个工具有几个就列几行。 */
function Tools() {
  const c = pageColors;
  const all = () => barTools().filter((tool) => tool.enabled).flatMap((tool) => barsOf(tool).map((bar) => ({ tool, bar })));
  return (
    <If when={all().length}>
      <Section title={t("bar.tools")}>
        <Text style={{ paddingHorizontal: 14, paddingVertical: 10, fontSize: 12, lineHeight: 17, color: c().sub }}>{t("bar.toolsNote")}</Text>
        <Each of={all()} key={({ tool, bar }) => `${tool.id}#${bar.which}`}>
          {(one) => {
            const name = () => (one().bar.which ? `${one().tool.name} · ${one().bar.title}` : one().tool.name);
            return (
              <Line colors={c()} icon={<Badge size={24} color={one().tool} icon={one().bar.which ? (one().bar.icon ?? undefined) : undefined} />} title={name()} note={one().bar.note}>
                <Toggle label={name()} on={inBar(one().tool.id, one().bar.which)} onChange={(on) => showInBar(one().tool.id, on, one().bar.which)} />
              </Line>
            );
          }}
        </Each>
      </Section>
    </If>
  );
}

/** 别的应用的图标。配过快捷键的一直列着，应用没开也在。 */
function Others() {
  const c = pageColors;
  const blocked = signal(Shell.accessibility() === "none");
  const look = () => {
    blocked.set(Shell.accessibility() === "none");
    if (!blocked()) void loadTrays();
  };
  look();
  const kept = () => things().filter((one) => one.kind === "tray");
  /** 记住的是不是这一个：名字一样，或者没名字、位置一样。 */
  const same = (id: string, one: TrayIcon) => {
    const saved = trayOf(id);
    return saved?.app === one.app && (saved.name ? saved.name === one.titles[1] : saved.n === one.n && !one.titles[1]);
  };
  const fresh = () => (trays() ?? []).filter((one) => !kept().some((thing) => same(thing.id, one)));
  const open = (what: Promise<unknown>, name: string) => void what.catch((error: unknown) => notify(trayTrouble(error, name), true));
  const drop = (id: string) => {
    setHotkey(id, "");
    setAlias(id, "");
    if (!isOnHome(id) && !pref("barQuick").includes(id)) dropThing(id);
  };
  const find: Findable = "bar.others";
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: c().text }}>{t("bar.others")}</Text>
          <Text style={{ fontSize: 12, color: c().sub }}>{t("bar.othersNote")}</Text>
        </View>
        <If when={!blocked()}><Button colors={c()} title={t("bar.again")} onPress={look} /></If>
      </View>
      <Section>
        <If when={blocked()}>
          <Line colors={c()} find={find} title={t("bar.needs")}><Button colors={c()} title={t("tool.allow")} onPress={openGuide} /></Line>
        </If>
        <Each of={kept()} key={(one) => one.id}>
          {(one) => (
            <HotkeyLine colors={c()} icon={<RowIcon row={{ id: one().id, kind: "tray", title: one().title, value: "" }} size={24} />} command={{ id: one().id, title: one().title, hotkey: one().hotkey }}>
              <Button colors={c()} title={t("action.open")} label={`${t("action.open")}，${one().title}`} onPress={() => open(pressTray(one().id), one().title)} />
              <Button colors={c()} title={t("launcher.remove")} label={t("shortcut.drop", { name: one().title })} onPress={() => drop(one().id)} />
            </HotkeyLine>
          )}
        </Each>
        <Each of={fresh()} key={(one) => `${one.pid} ${one.n}`}>
          {(one) => (
            <Line colors={c()} icon={<If when={one().icon} else={<RowIcon row={{ id: "", kind: "tray", title: "", value: "" }} size={24} />}><Image src={one().icon} style={{ width: 24, height: 24, objectFit: "contain" }} /></If>} title={trayTitle(one())}>
              <If when={one().app}>
                <Button colors={c()} title={t("bar.key")} label={`${t("bar.key")}，${trayTitle(one())}`} onPress={() => keepThing({ id: trayId(one()), kind: "tray", title: trayTitle(one()), value: "" })} />
              </If>
              <Button colors={c()} title={t("action.open")} label={`${t("action.open")}，${trayTitle(one())}`} onPress={() => open(openTray(one()), trayTitle(one()))} />
            </Line>
          )}
        </Each>
        <If when={!blocked() && trays() && !trays()!.length}><Line colors={c()} title={t(traysTrouble() ? "bar.unread" : "bar.none")} /></If>
      </Section>
    </View>
  );
}
