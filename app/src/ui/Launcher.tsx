// 启动器页：搜索框多高，打开时下面摆什么。小组件页：把工具的卡片放到桌面上。
import { type JSX, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { FileDialog } from "nsh/desktop";
import { barFont, barHeight, barWidth, chooseShows, HEIGHT, plain, setBarHeight, setBarWidth, SHOWS, type Shows, shows, WIDTH } from "../launcher";
import { BUILT_IN, canGo, engineNow, goesTo, listed, placeName, toggleGo } from "../elsewhere";
import { movedTo, pref, setPref, type Source, SOURCES, without, withOne } from "../prefs";
import { forgetSums, sums } from "../sums";
import { folders, forgetPast, forgetPicks, past, searches, setFolders, unhide } from "../search";
import { isEngine } from "../spot";
import { colors, pageColors } from "../state";
import { t } from "../text";
import { alpha } from "../theme";
import { commands, hasCard, homeCards, homeIcons, isOnHome, moveCard, moveIcon, resetHome, rowOf, seen, showCard, type Tool, toggleOnHome, tools, widenCard } from "../tools";
import { onDesktop, toggleDesktop } from "./Desktop";
import type { Page } from "./Main";
import { accent, Button, Choice, Empty, fieldStyle, Heading, Line, Symbol, Toggle } from "./parts";
import { More, PrefChoice, PrefRange, PrefToggle, Range } from "./Pref";
import { notify } from "./Toast";
import type { ThingKind } from "../things";
import { Badge, RowIcon } from "./RowIcon";
import { Section } from "./Settings";

/** 用户配过的那几种，各叫什么。 */
export const KINDS = { app: "kind.app", system: "source.system", file: "kind.file", folder: "kind.folder", setting: "main.settings", place: "files.note", tray: "bar.icon" } as const satisfies Record<ThingKind, string>;

async function addFolder(): Promise<void> {
  const folder = await FileDialog.openFolder({ title: t("files.add") });
  if (folder && !folders().includes(folder)) setFolders([...folders(), folder]);
}

export function Launcher() {
  return (
    <>
      <View style={{ gap: 10 }}>
        <Heading colors={pageColors()}>{t("launcher.shows")}</Heading>
        <View role="radiogroup" accessibilityLabel={t("launcher.shows")} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(156px, 1fr))", gap: 16 }}>
          <Each of={SHOWS}>{(one) => <ShowCard shows={one()} />}</Each>
        </View>
        <Text style={{ fontSize: 12, color: pageColors().sub }}>{t(plain() ? "launcher.plainNote" : "home.styleNote")}</Text>
      </View>
      <Bar />
      <If when={!plain()}>
        <Cards />
        <Commands />
      </If>
      <Sources />
      <Elsewhere />
      <More has={["files.folders", "pref.care", "pref.pinyin", "pref.learn", "pref.history", "pref.selection", "pref.rows", "pref.density", "pref.side", "pref.preview", "pref.hidden"]}>
      <Section title={t("launcher.how")}>
        <PrefChoice name="care" note={t(`care.${pref("care")}Note`)} options={[["loose", t("care.loose")], ["usual", t("care.usual")], ["strict", t("care.strict")]]} />
        <PrefToggle name="pinyin" note={t("pref.pinyinNote")} />
        <PrefToggle name="learn" note={t("pref.learnNote")}><Button colors={pageColors()} title={t("pref.forget")} label={`${t("pref.forget")}，${t("pref.learn")}`} onPress={() => { forgetPicks(); notify(t("pref.forgot")); }} /></PrefToggle>
        <PrefToggle name="history" note={t("pref.historyNote")}><If when={past().length || sums().length}><Button colors={pageColors()} title={t("pref.forget")} label={`${t("pref.forget")}，${t("pref.history")}`} onPress={() => { forgetPast(); forgetSums(); }} /></If></PrefToggle>
        <PrefToggle name="selection" note={t("pref.selectionNote")} />
      </Section>
      <Section title={t("launcher.look")}>
        <PrefRange name="rows" min={5} max={12} step={1} />
        <PrefChoice name="density" options={[["tight", t("density.tight")], ["usual", t("density.usual")], ["roomy", t("density.roomy")]]} />
        <PrefToggle name="side" note={t("pref.sideNote")} />
        <PrefToggle name="preview" note={t("pref.previewNote")} />
      </Section>
      <Section title={t("pref.hidden")}>
        <Each of={pref("hidden")} key={(one) => one.id}>
          {(one) => (
            <Line colors={pageColors()} title={one().title} note={one().id.startsWith("/") ? one().id : undefined}>
              <Button colors={pageColors()} title={t("hidden.back")} label={`${t("hidden.back")}，${one().title}`} onPress={() => unhide(one().id)} />
            </Line>
          )}
        </Each>
        <Line colors={pageColors()} find="pref.hidden" title={t(pref("hidden").length ? "hidden.more" : "hidden.none")} note={t("hidden.note")}>
          <Button colors={pageColors()} title={t("hidden.folder")} onPress={() => void hideFolder()} />
        </Line>
      </Section>
      <Section title={t("files.title")}>
        <Line colors={pageColors()} find="files.folders" title={t("files.folders")} note={t("files.foldersNote")}>
          <Button colors={pageColors()} title={t("files.add")} onPress={() => void addFolder()} />
        </Line>
        <Each of={folders()} key={(path) => path}>
          {(path) => (
            <Line colors={pageColors()} title={path().split("/").at(-1) ?? path()} note={path()}>
              <Button colors={pageColors()} title={t("files.remove")} label={`${t("files.remove")}，${path()}`} onPress={() => setFolders(folders().filter((one) => one !== path()))} />
            </Line>
          )}
        </Each>
      </Section>
      </More>
    </>
  );
}

async function hideFolder(): Promise<void> {
  const folder = await FileDialog.openFolder({ title: t("hidden.folder") });
  if (folder) setPref("hidden", [...pref("hidden").filter((one) => one.id !== folder), { id: folder, title: folder.split("/").at(-1) || folder }]);
}

const SOURCE_SYMBOL: Record<Source, string> = { command: "command", app: "app.fill", system: "gear", setting: "gearshape", file: "doc" };
/** 搜什么：逐种开关；要自己排先后时，能上下挪。 */
function Sources() {
  const mine = () => pref("order") === "mine";
  const known = () => [...pref("sources").filter((one) => SOURCES.includes(one as Source)), ...SOURCES.filter((one) => !pref("sources").includes(one))] as Source[];
  const all = () => (mine() ? known() : [...SOURCES]);
  return (
    <Section title={t("launcher.sources")}>
      <PrefChoice name="order" note={t(mine() ? "order.mineNote" : "order.bestNote")} options={[["best", t("order.best")], ["mine", t("order.mine")]]} />
      <Each of={all()} key={(one) => one}>
        {(one, i) => (
          <Placed symbol={SOURCE_SYMBOL[one()]} title={t(`source.${one()}`)} at={mine() ? i() : -1} last={all().length - 1} move={(to) => setPref("sources", movedTo(known(), one(), to))}>
            <Toggle label={t(`source.${one()}`)} on={searches(one())} onChange={(on) => setPref("off", (on ? without : withOne)(pref("off"), one() as string))} />
          </Placed>
        )}
      </Each>
    </Section>
  );
}

/** 拿打的字还能去哪。 */
function Elsewhere() {
  const all = listed;
  const engines = (): [string, string][] => [["auto", t("engine.auto")], ["google", "Google"], ["bing", "Bing"], ["baidu", "百度"], ["duckduckgo", "DuckDuckGo"], ["custom", t("engine.custom")]];
  const rest = () => [...BUILT_IN.filter((id) => !goesTo(id)), ...canGo().filter((id) => !goesTo(id))];
  const nameOf = (id: string) => (commands().get(id) ? `${placeName(id)}（${commands().get(id)!.tool.name}）` : placeName(id));
  const SYMBOL: Record<string, string> = { web: "globe", dict: "character.book.closed", files: "doc", inside: "doc.text.magnifyingglass", market: "bag" };
  return (
    <Section title={t("launcher.elsewhere")}>
      <PrefToggle name="always" note={t("pref.alwaysNote")} />
      <Each of={all()} key={(id) => id}>
        {(id, i) => (
          <Placed tool={commands().get(id())?.tool} icon={commands().get(id())?.icon} symbol={SYMBOL[id()] ?? "questionmark"} title={placeName(id())} note={SYMBOL[id()] ? undefined : (commands().get(id())?.tool.name ?? t("go.missing"))} at={i()} last={all().length - 1} move={(to) => setPref("elsewhere", movedTo(all(), id(), to))}>
            <Button colors={pageColors()} title={t("launcher.remove")} label={t("home.remove", { name: placeName(id()) })} onPress={() => toggleGo(id())} />
          </Placed>
        )}
      </Each>
      <Line colors={pageColors()} find="launcher.elsewhere" title={t(all().length ? "go.more" : "go.none")}>
        <Choice colors={pageColors()} label={t("go.pick")} value="" options={[{ value: "", title: t("go.pick") }, ...rest().map((id) => ({ value: id, title: nameOf(id) }))]} onChange={(id) => id && toggleGo(id)} />
      </Line>
      <PrefChoice name="engine" note={pref("engine") === "custom" ? t(engineNow() === "custom" ? "engine.ok" : "engine.how") : undefined} options={engines() as never}>
        <If when={pref("engine") === "custom"}>
          <Input
            autoCorrect={false}
            autoCapitalize="none"
            accessibilityLabel={t("engine.url")}
            placeholder="https://…?q={query}"
            value={pref("engineUrl")}
            onChange={({ value }) => setPref("engineUrl", value.trim())}
            style={{ ...fieldStyle(pageColors(), !isEngine(pref("engineUrl"))), width: 260, placeholderColor: pageColors().sub }}
          />
        </If>
      </PrefChoice>
    </Section>
  );
}

/** 搜索框的高度，上面照原大小画一个，拖的时候就能看到。 */
function Bar() {
  return (
    <View style={{ gap: 8 }}>
      <Heading colors={pageColors()}>{t("launcher.bar")}</Heading>
      <View accessible={false} style={{ height: HEIGHT.max + 40, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: pageColors().shore }}>
        <View style={{ width: `${(plain() ? barWidth() : WIDTH.max) / WIDTH.max * 94}%`, height: barHeight(), paddingHorizontal: 20, gap: 10, borderRadius: plain() ? barHeight() / 2 : 20, flexDirection: "row", alignItems: "center", backgroundColor: colors().panel, boxShadow: `0 0 0 0.5px ${alpha(pageColors().text, 0.16)}, 0 8px 24px rgba(0, 0, 0, 0.16)` }}>
          <Symbol name="magnifyingglass" size={barFont() - 3} color={colors().sub} />
          <Text style={{ flex: 1, numberOfLines: 1, fontSize: barFont(), color: colors().sub }}>{t("search.hint")}</Text>
        </View>
      </View>
      <Section>
        <Line colors={pageColors()} find="launcher.height" title={t("launcher.height")}>
          <Size name={t("launcher.height")} range={HEIGHT} value={barHeight()} step={2} change={setBarHeight} />
        </Line>
        <If when={plain()}>
          <Line colors={pageColors()} find="launcher.width" title={t("launcher.width")}>
            <Size name={t("launcher.width")} range={WIDTH} value={barWidth()} step={10} change={setBarWidth} />
          </Line>
        </If>
      </Section>
    </View>
  );
}

/** 一条滑块，改过的能恢复。 */
function Size(props: { name: string; range: typeof HEIGHT; value: number; step: number; change: (to: number) => void }) {
  return (
    <>
      <If when={props.value !== props.range.usual}><Button colors={pageColors()} title={t("home.reset")} label={`${t("home.reset")}，${props.name}`} onPress={() => props.change(props.range.usual)} /></If>
      <Range name={props.name} min={props.range.min} max={props.range.max} step={props.step} value={props.value} change={props.change} />
    </>
  );
}

/** 有卡片的工具，摆出来的在前，照首页的顺序。 */
function Cards() {
  const on = () => homeCards().map((card) => card.tool);
  const all = () => [...on(), ...withCards().filter((tool) => !hasCard(tool.id))];
  const wide = (id: string) => homeCards().find((card) => card.tool.id === id)?.wide === true;
  return (
    <If when={all().length}>
      <Section title={t("launcher.cards")}>
        <Each of={all()} key={(tool) => tool.id}>
          {(tool, i) => (
            <Placed tool={tool()} title={tool().name} at={hasCard(tool().id) ? i() : -1} last={on().length - 1} move={(to) => moveCard(tool().id, to)}>
              <If when={hasCard(tool().id)}>
                <Button colors={pageColors()} title={t(wide(tool().id) ? "home.narrow" : "home.widen")} label={`${t(wide(tool().id) ? "home.narrow" : "home.widen")}，${tool().name}`} onPress={() => widenCard(tool().id)} />
              </If>
              <Toggle label={t("launcher.card", { name: tool().name })} on={hasCard(tool().id)} onChange={(next) => showCard(tool().id, next)} />
            </Placed>
          )}
        </Each>
      </Section>
    </If>
  );
}

/** 摆出来的命令。上面搜一条就能加。 */
function Commands() {
  const text = signal("");
  const wanted = () => text().trim().toLowerCase();
  const found = () =>
    !wanted() ? [] : tools().filter((tool) => tool.enabled && !tool.problem).flatMap((tool) => seen(tool).map((c) => ({ ...c, tool })))
      .filter((c) => !isOnHome(c.id) && [c.title, c.tool.name].some((word) => word.toLowerCase().includes(wanted()))).slice(0, 6);
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Text role="header" style={{ flex: 1, fontSize: 13, fontWeight: 600, color: pageColors().text }}>{t("launcher.commands")}</Text>
        <Button colors={pageColors()} title={t("home.reset")} label={t("launcher.reset")} onPress={resetHome} />
        <Input
          autoCorrect={false}
          accessibilityLabel={t("home.search")}
          placeholder={t("home.search")}
          value={text()}
          onChange={({ value }) => text.set(value)}
          style={{ ...fieldStyle(pageColors()), width: 200, height: 30, borderRadius: 15, paddingHorizontal: 13, borderWidth: 0, backgroundColor: pageColors().selected, placeholderColor: pageColors().sub }}
        />
      </View>
      <Section>
        <Each of={found()} key={(c) => c.id}>
          {(command) => (
            <Placed tool={command().tool} icon={command().icon} title={command().title} note={command().tool.name} at={-1} last={-1} move={() => {}}>
              <Button colors={pageColors()} title={t("home.addIcon")} label={`${t("home.addIcon")}，${command().title}`} onPress={() => { toggleOnHome(command().id); text.set(""); }} />
            </Placed>
          )}
        </Each>
        <If when={wanted() && !found().length}><Line colors={pageColors()} title={t("search.none", { text: text().trim() })} /></If>
        <If when={!wanted()}>
          <Each of={homeIcons()} key={(id) => id}>
            {(id, i) => (
              <If when={commands().get(id())} else={
                <If when={rowOf(id())}>
                  {(row) => (
                    <Placed picture={<RowIcon row={row()} size={24} />} title={row().title} note={t(row().kind === "chain" ? "main.chains" : KINDS[row().kind as ThingKind])} at={i()} last={homeIcons().length - 1} move={(to) => moveIcon(id(), to)}>
                      <Button colors={pageColors()} title={t("launcher.remove")} label={t("home.remove", { name: row().title })} onPress={() => toggleOnHome(id())} />
                    </Placed>
                  )}
                </If>
              }>
                {(command) => (
                  <Placed tool={command().tool} icon={command().icon} title={command().title} note={command().tool.enabled ? command().tool.name : `${command().tool.name}，${t("tools.disabled")}`} at={i()} last={homeIcons().length - 1} move={(to) => moveIcon(id(), to)}>
                    <Button colors={pageColors()} title={t("launcher.remove")} label={t("home.remove", { name: command().title })} onPress={() => toggleOnHome(id())} />
                  </Placed>
                )}
              </If>
            )}
          </Each>
          <If when={!homeIcons().length}><Line colors={pageColors()} title={t("launcher.noCommands")} /></If>
        </If>
      </Section>
    </View>
  );
}

/** 摆出来的一样东西：图标、名字、上下挪。`at` 是 -1 的还没摆。 */
export function Placed(props: { tool?: Tool; icon?: string; /** 自己画的图标，24 见方。 */ picture?: JSX.Element; /** 不是工具的，用一个系统符号。 */ symbol?: string; title: string; note?: string; at: number; last: number; move: (to: number) => void; children?: JSX.Element }) {
  const c = pageColors;
  const step = (by: number, name: "launcher.up" | "launcher.down", symbol: string, or: string) => {
    const off = () => props.at < 0 || props.at + by < 0 || props.at + by > props.last;
    return (
      <View role="button" accessibilityLabel={t(name, { name: props.title })} disabled={off()} onPress={() => props.move(props.at + by)} hoverStyle={{ backgroundColor: c().selected }} disabledStyle={{ opacity: 0.3 }} style={{ width: 24, height: 24, borderRadius: 7, alignItems: "center", justifyContent: "center" }}>
        <Symbol name={symbol} size={10} color={c().text} or={or} />
      </View>
    );
  };
  return (
    <View style={{ minHeight: 46, marginLeft: 14, paddingRight: 14, paddingVertical: 8, gap: 10, flexDirection: "row", alignItems: "center", borderBottomWidth: 1, borderColor: alpha(c().text, 0.1) }}>
      <If when={props.tool} else={props.picture ??
        <View style={{ width: 24, height: 24, borderRadius: 6.5, alignItems: "center", justifyContent: "center", backgroundColor: alpha(c().text, 0.09) }}><Symbol name={props.symbol ?? "circle"} size={11} color={c().text} /></View>
      }>
        {(tool) => <Badge size={24} color={tool()} icon={props.icon} />}
      </If>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ fontSize: 13, numberOfLines: 1, color: c().text }}>{props.title}</Text>
        <If when={props.note}>{(note) => <Text style={{ fontSize: 12, numberOfLines: 1, color: c().sub }}>{note()}</Text>}</If>
      </View>
      <If when={props.at >= 0 && props.last > 0}>
        <View style={{ flexDirection: "row" }}>
          {step(-1, "launcher.up", "chevron.up", "↑")}
          {step(1, "launcher.down", "chevron.down", "↓")}
        </View>
      </If>
      {props.children}
    </View>
  );
}

/** 打开时显示什么，画个大概。 */
function ShowCard(props: { shows: Shows }) {
  const chosen = () => shows() === props.shows;
  const name = () => t(props.shows === "search" ? "launcher.search" : `home.style.${props.shows}`);
  const ink = (strength: number) => alpha(pageColors().text, strength);
  const dots = (count: number, size: number) => (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: size * 0.7 }}>
      <Each of={Array.from({ length: count }, (_, i) => i)}>{() => <View style={{ width: size, height: size, borderRadius: size * 0.26, backgroundColor: ink(0.4) }} />}</Each>
    </View>
  );
  return (
    <View role="radio" accessibilityLabel={name()} accessibilityState={{ checked: chosen() }} onPress={() => chooseShows(props.shows)} style={{ gap: 6 }}>
      <View style={{ height: 96, padding: 10, gap: 8, borderRadius: 12, justifyContent: props.shows === "search" ? "center" : "flex-start", backgroundColor: pageColors().water, borderWidth: chosen() ? 3 : 1, borderColor: chosen() ? accent() : pageColors().selected }}>
        <If when={props.shows !== "search"} else={
          <View style={{ height: 22, paddingHorizontal: 8, gap: 6, borderRadius: 11, flexDirection: "row", alignItems: "center", backgroundColor: ink(0.12) }}>
            <View style={{ width: 8, height: 8, borderRadius: 4, borderWidth: 1.5, borderColor: ink(0.5) }} />
            <View style={{ width: 56, height: 5, borderRadius: 2, backgroundColor: ink(0.3) }} />
          </View>
        }>
          <View style={{ height: 8, width: 64, borderRadius: 3, backgroundColor: ink(0.25) }} />
        </If>
        <If when={props.shows === "panel"}>
          <View style={{ flex: 1, flexDirection: "row", gap: 6 }}>
            <View style={{ flex: 1, borderRadius: 6, backgroundColor: ink(0.15) }} />
            <View style={{ flex: 1, borderRadius: 6, backgroundColor: ink(0.15) }} />
          </View>
          {dots(5, 12)}
        </If>
        <If when={props.shows === "icons"}>{dots(10, 16)}</If>
        <If when={props.shows === "list"}>
          <Each of={[70, 54, 62, 46]}>
            {(width) => (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: ink(0.4) }} />
                <View style={{ width: width(), height: 5, borderRadius: 2, backgroundColor: ink(0.2) }} />
              </View>
            )}
          </Each>
        </If>
      </View>
      <Text style={{ fontSize: 13, color: pageColors().text }}>{chosen() ? t("theme.current", { name: name() }) : name()}</Text>
    </View>
  );
}

const withCards = () => tools().filter((tool) => tool.enabled && tool.widget && !tool.problem);

export function Widgets(props: { go: (page: Page) => void }) {
  return (
    <If when={withCards().length} else={
      <Empty colors={pageColors()} symbol="rectangle.3.group" title={t("widgets.none")} note={t("widgets.noneNote")}>
        <Button colors={pageColors()} title={t("market.open")} onPress={() => props.go("store")} />
      </Empty>
    }>
      <Section title={t("widgets.desktop")}>
        <Each of={withCards()} key={(tool) => tool.id}>
          {(tool) => (
            <Placed tool={tool()} title={tool().name} note={tool().summary} at={-1} last={-1} move={() => {}}>
              <Toggle label={t("widgets.on", { name: tool().name })} on={onDesktop(tool().id)} onChange={() => toggleDesktop(tool().id)} />
            </Placed>
          )}
        </Each>
      </Section>
      <Section>
        <Line colors={pageColors()} title={t("widgets.launcher")} note={t("widgets.note")}>
          <Button colors={pageColors()} title={t("widgets.arrange")} onPress={() => props.go("launcher")} />
        </Line>
      </Section>
    </If>
  );
}
