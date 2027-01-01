// Atlas 替每个工具管的：放在哪、快捷键、权限、更新、卸载。样子和设置在工具自己的窗口里。
import { Tools } from "atlas-native";
import { type JSX, platform, resource, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { guestsFor, loadDoor } from "../abilities";
import { linkFor } from "../ai";
import { canBar, inBar, showInBar } from "../bar";
import { shadesOf } from "../categories";
import { t } from "../text";
import { brokenReason, configure, farewell, restart, start, stopTool, troubleOf } from "../runner";
import { type Offer, fetchOffer, isBusy, during, reasonOf, refreshMarket, update, updates } from "../market";
import { alpha, type Colors } from "../theme";
import { aliasOf, hasCard, hasSettings, refreshTools, runsWhen, seen, showCard, startsItself, type Tool, toolOf } from "../tools";
import { effectText } from "./AiDoor";
import { HotkeyLine } from "./HotkeyLine";
import { languageName, openInstall, sizeText, sourceName } from "./Install";
import { openMain } from "./Main";
import { Button, Dark, edge, fieldStyle, Group, Heading, Line, Look, Segments, Toggle } from "./parts";
import { PermissionLine, permissionName } from "./Permissions";
import { Badge } from "./RowIcon";
import { TOOL_HEIGHT } from "./ToolView";

export function ToolCard(props: { tool: string; gone: () => void }) {
  const c = Look();
  return (
    <Scroll style={{ height: TOOL_HEIGHT }}>
      <If when={toolOf(props.tool)}>
        {(tool) => (
          <View style={{ paddingHorizontal: 20, paddingVertical: 8, gap: 16 }}>
            <Group colors={c()}>
              <Line colors={c()} title={tool().name} note={tool().summary}>
                <If when={hasSettings(tool()) && tool().enabled}><Button colors={c()} title={t("card.open")} onPress={() => configure(props.tool)} /></If>
                <Toggle label={t("card.enabled")} on={tool().enabled} onChange={(on) => void enable(tool(), on)} />
              </Line>
            </Group>
            <Alerts tool={tool()} />
            <Tabs tool={tool()} />
            <Body tool={tool()} gone={props.gone} />
          </View>
        )}
      </If>
    </Scroll>
  );
}

/** 开或者停用一个工具。 */
export async function enable(tool: Tool, on: boolean): Promise<void> {
  if (!on) await farewell(tool.id);
  Tools.enable(tool.id, on);
  refreshTools();
  if (!on) stopTool(tool.id);
  else if (startsItself(tool)) start(tool.id);
}

/** 要先处理的：读不了、停了、有新版。没有就什么都不显示。 */
export function Alerts(props: { tool: Tool }) {
  const colors = Look();
  const id = () => props.tool.id;
  const offer = () => updates().find((one) => one.id === id());
  return (
    <If when={props.tool.problem || troubleOf(id()) || brokenReason(id()) || offer()}>
      <Group colors={colors()}>
        <If when={props.tool.problem}>
          {(problem) => (
            <Line colors={colors()} title={t(problem().key, { detail: problem().detail })}>
              <Button colors={colors()} title={t("card.reload")} onPress={() => { Tools.reload(id()); refreshTools(); }} />
            </Line>
          )}
        </If>
        <If when={troubleOf(id())}>{(text) => <Line colors={colors()} title={text()}><Button colors={colors()} title={t("tool.restart")} onPress={() => restart(id())} /></Line>}</If>
        <If when={brokenReason(id())}>
          <Line colors={colors()} title={t(brokenReason(id()) === "escaped" ? "tool.escaped" : "tool.silent", { tool: props.tool.name })}><Button colors={colors()} title={t("tool.restart")} onPress={() => restart(id())} /></Line>
        </If>
        <If when={offer()}>{(offer) => <UpdateLine offer={offer()} />}</If>
      </Group>
    </If>
  );
}

type TextKey = Parameters<typeof t>[0];
interface Section {
  id: "about" | "keys" | "permissions";
  title: TextKey;
  /** 写在名字后面的数；没有这一栏的是 `null`。 */
  count: (tool: Tool) => number | null | undefined;
  view: (props: { tool: Tool; gone: () => void }) => JSX.Element;
}
/** 工具页分几栏。Atlas 以后要多管一样，在这里加一项；没内容的栏不出现。 */
const SECTIONS: Section[] = [
  { id: "about", title: "card.about", count: () => undefined, view: (props) => <About {...props} /> },
  { id: "keys", title: "card.keys", count: (tool) => (tool.problem || !seen(tool).length ? null : seen(tool).filter((one) => one.hotkey).length || undefined), view: (props) => <KeyTable tool={props.tool} /> },
  { id: "permissions", title: "card.permissions", count: (tool) => (tool.permissions?.length ?? 0) + (tool.abilities?.length ?? 0) || null, view: (props) => <Allowed tool={props.tool} /> },
];
/** 换一个工具还停在同一栏，方便挨个看。 */
const at = signal<Section["id"]>("about");
const sectionsOf = (tool: Tool) => SECTIONS.filter((one) => one.count(tool) !== null);
const current = (tool: Tool) => sectionsOf(tool).find((one) => one.id === at()) ?? SECTIONS[0]!;

export function Tabs(props: { tool: Tool }) {
  return <Segments colors={Look()()} label={t("card.title")} value={current(props.tool).id} options={sectionsOf(props.tool).map((one) => ({ value: one.id, title: t(one.title), count: one.count(props.tool) }))} onChange={(next) => at.set(next)} />;
}

export function Body(props: { tool: Tool; gone: () => void }) {
  return <Each of={[current(props.tool)]} key={(one) => one.id}>{(one) => <View style={{ gap: 20 }}>{one().view(props)}</View>}</Each>;
}

/** 一个工具能露面的地方，或者能带去的地方。以后多一处，在这里加一项。 */
interface Place {
  id: string;
  title: TextKey;
  note: (tool: Tool) => string;
  fits: (tool: Tool) => boolean;
  on: (tool: Tool) => boolean;
  set: (tool: Tool, on: boolean) => void;
  picture: (props: { tool: Tool; on: boolean }) => JSX.Element;
}
const PLACES: Place[] = [
  { id: "card", title: "home.widget", note: () => t("home.widgetNote"), fits: (tool) => Boolean(tool.widget && tool.enabled), on: (tool) => hasCard(tool.id), set: (tool, on) => showCard(tool.id, on), picture: (props) => <HomePicture {...props} /> },
  { id: "bar", title: "bar.title", note: (tool) => tool.menuBar?.note || t("bar.note"), fits: (tool) => Boolean(canBar(tool) && tool.enabled), on: (tool) => inBar(tool.id), set: (tool, on) => void showInBar(tool.id, on), picture: (props) => <BarPicture {...props} /> },
  {
    id: "sync", title: "card.sync", note: (tool) => (Tools.syncStatus() ? tool.sync!.what : `${tool.sync!.what}\n${t("card.syncFirst")}`), fits: (tool) => Boolean(tool.sync), on: (tool) => tool.sync!.on,
    set: (tool, on) => { Tools.setSync(tool.id, on); refreshTools(); }, picture: (props) => <SyncPicture {...props} />,
  },
];

/** 小图里的一条灰线，当作字。 */
function Stroke(props: { width: number | `${number}%`; height?: number }) {
  const c = Look();
  return <View style={{ width: props.width, height: props.height ?? 4, borderRadius: 3, backgroundColor: alpha(c().text, 0.16) }} />;
}
const sheet = (c: Colors) => ({ backgroundColor: c.land, boxShadow: `0 0 0 1px ${alpha(c.text, 0.08)}, 0 4px 12px rgba(0, 0, 0, 0.08)` });

function HomePicture(props: { tool: Tool; on: boolean }) {
  const c = Look();
  return (
    <View style={{ position: "absolute", left: 26, right: 26, top: 14, height: 110, padding: 9, gap: 9, borderRadius: 11, ...sheet(c()) }}>
      <Stroke width="46%" height={5} />
      <View style={{ flexDirection: "row", gap: 7 }}>
        <View style={{ flex: 1.4, height: 48, padding: 7, gap: 6, borderRadius: 8, backgroundColor: props.on ? alpha(shadesOf(props.tool)[0], 0.24) : alpha(c().text, 0.05) }}>
          <Badge size={16} color={props.tool} off={!props.on} />
          <Stroke width="80%" />
          <Stroke width="55%" />
        </View>
        <View style={{ flex: 1, height: 48, borderRadius: 8, backgroundColor: alpha(c().text, 0.05) }} />
      </View>
    </View>
  );
}
function BarPicture(props: { tool: Tool; on: boolean }) {
  const c = Look();
  return (
    <View style={{ position: "absolute", left: 26, right: 26, top: 14, height: 110, borderRadius: 11, overflow: "hidden", ...sheet(c()) }}>
      <View style={{ height: 20, paddingHorizontal: 9, gap: 7, flexDirection: "row", alignItems: "center", backgroundColor: alpha(c().text, 0.06) }}>
        <Stroke width={12} />
        <Stroke width={18} />
        <View style={{ flex: 1 }} />
        <Badge size={13} color={props.tool} off={!props.on} />
        <Stroke width={9} />
        <Stroke width={20} />
      </View>
      <If when={props.on}>
        <View style={{ position: "absolute", right: 22, top: 26, width: 74, height: 52, padding: 8, gap: 6, borderRadius: 8, backgroundColor: alpha(shadesOf(props.tool)[0], 0.24) }}><Stroke width="75%" /><Stroke width="50%" /><Stroke width="62%" /></View>
      </If>
    </View>
  );
}
function SyncPicture(props: { tool: Tool; on: boolean }) {
  const c = Look();
  const screen = () => (
    <View style={{ width: 62, height: 44, padding: 8, gap: 5, borderRadius: 7, ...sheet(c()) }}><Stroke width="80%" /><Stroke width="55%" /><Stroke width="68%" /></View>
  );
  return (
    <View style={{ flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10 }}>
      {screen()}
      <Badge size={24} color={props.tool} off={!props.on} />
      {screen()}
    </View>
  );
}

/** 开关画成它的样子：开了，小图里就有它。`wide` 是横着占满一行，图在左边。 */
function PlaceTile(props: { place: Place; tool: Tool; wide: boolean }) {
  const c = Look();
  const on = () => props.place.on(props.tool);
  return (
    <View role="group" accessibilityLabel={t(props.place.title)} style={{ borderRadius: 14, overflow: "hidden", flexDirection: props.wide ? "row" : "column", gridColumn: props.wide ? "1 / -1" : undefined, backgroundColor: c().water, boxShadow: edge() }}>
      <View accessible={false} style={{ width: props.wide ? "44%" : undefined, height: 96, overflow: "hidden", pointerEvents: "none", backgroundColor: on() ? alpha(shadesOf(props.tool)[0], 0.16) : alpha(c().text, 0.04) }}>{props.place.picture({ get tool() { return props.tool; }, get on() { return on(); } })}</View>
      <View style={{ flex: props.wide ? 1 : undefined, paddingHorizontal: 14, paddingVertical: 11, gap: 10, flexDirection: "row", alignItems: props.wide ? "center" : "flex-start" }}>
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={{ fontSize: 13, fontWeight: 600, color: c().text }}>{t(props.place.title)}</Text>
          <Text style={{ fontSize: 12, lineHeight: 17, color: c().sub }}>{props.place.note(props.tool)}</Text>
        </View>
        <Toggle label={t(props.place.title)} on={on()} onChange={(next) => props.place.set(props.tool, next)} />
      </View>
    </View>
  );
}

/** 概况：能出现在哪、介绍、来历、卸载。 */
function About(props: { tool: Tool; gone: () => void }) {
  const c = Look();
  const removing = signal(false);
  const id = () => props.tool.id;
  const places = () => PLACES.filter((place) => place.fits(props.tool));
  const used = resource(id, (one) => Tools.footprint().then((all) => (all as Record<string, { data: number; memory: number }>)[one]).catch(() => undefined));
  const facts = () => [
    [t("store.fact.maker"), sourceName(props.tool)],
    [t("store.fact.category"), t(`category.${props.tool.category}`)],
    [t("store.fact.version"), props.tool.version],
    [t("store.fact.size"), sizeText(props.tool.size ?? 0)],
    [t("store.fact.data"), used() ? sizeText(used()!.data) : ""],
    [t("store.fact.memory"), used()?.memory ? sizeText(used()!.memory) : ""],
    [t("store.fact.running"), t(`store.${runsWhen(props.tool)}`)],
    [t("store.fact.languages"), (props.tool.languages ?? []).map(languageName).join(t("install.and"))],
  ].filter(([, value]) => value) as [string, string][];
  const remove = async (deleteData: boolean) => {
    await farewell(id());
    stopTool(id());
    Tools.uninstall(id(), deleteData);
    refreshTools();
    refreshMarket();
    props.gone();
  };
  return (
    <>
      <If when={places().length}>
        <View style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(216px, 1fr))", gap: 12 }}>
          <Each of={places()} key={(place) => place.id}>{(place, i) => <PlaceTile place={place()} tool={props.tool} wide={places().length % 2 === 1 && i() === places().length - 1} />}</Each>
        </View>
      </If>
      <If when={props.tool.about}>
        {(about) => <View style={{ gap: 8 }}><Each of={about().split(/\n\s*\n/).filter(Boolean)} key="index">{(part) => <Text style={{ maxWidth: 560, fontSize: 13, lineHeight: 21, color: c().text }}>{part()}</Text>}</Each></View>}
      </If>
      <View style={{ paddingHorizontal: 14, paddingVertical: 14, borderRadius: 14, backgroundColor: c().water, boxShadow: edge(), display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(134px, 1fr))", columnGap: 16, rowGap: 14 }}>
        <Each of={facts()} key={([name]) => name}>
          {(fact) => (
            <View style={{ gap: 3 }}>
              <Text style={{ fontSize: 11, color: c().sub }}>{fact()[0]}</Text>
              <Text style={{ fontSize: 13, color: c().text }}>{fact()[1]}</Text>
            </View>
          )}
        </Each>
      </View>
      <View style={{ minHeight: 28, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 8 }}>
        <If when={removing()} else={<Button colors={c()} title={t("card.remove")} label={`${t("card.remove")}，${props.tool.name}`} onPress={() => removing.set(true)} />}>
          <Button colors={c()} title={t("card.cancel")} onPress={() => removing.set(false)} />
          <Button colors={c()} title={t("card.removeKeep")} onPress={() => void remove(false)} />
          <Button colors={c()} title={t("card.removeAll")} onPress={() => void remove(true)} />
        </If>
      </View>
    </>
  );
}

/** 命令多到这么多，才给一个找的框。 */
const MANY = 10;
/** 这个工具的全部命令，键和别名当场改。和“快捷键”页是同一份。 */
function KeyTable(props: { tool: Tool }) {
  const c = Look();
  const text = signal("");
  const all = () => seen(props.tool);
  const wanted = () => text().trim().toLowerCase();
  const found = () => all().filter((one) => !wanted() || [one.title, aliasOf(one.id)].some((word) => word.toLowerCase().includes(wanted())));
  return (
    <View style={{ gap: 10 }}>
      <If when={all().length > MANY}>
        <Input
          autoCorrect={false}
          accessibilityLabel={t("card.findKey")}
          placeholder={t("card.findKey")}
          value={text()}
          onChange={({ value }) => text.set(value)}
          style={{ ...fieldStyle(c()), height: 30, borderRadius: 9, paddingHorizontal: 10, borderWidth: 0, backgroundColor: c().water, placeholderColor: c().sub }}
        />
      </If>
      <If when={found().length} else={<Text style={{ padding: 4, fontSize: 13, color: c().sub }}>{t("search.none", { text: text().trim() })}</Text>}>
        <Group colors={c()}><Each of={found()} key={(one) => one.id}>{(one) => <HotkeyLine command={one()} colors={c()} />}</Each></Group>
      </If>
    </View>
  );
}

function Allowed(props: { tool: Tool }) {
  const c = Look();
  if (props.tool.abilities?.length) void loadDoor().catch((error: unknown) => console.warn(String(error)));
  const asks = () => props.tool.permissions?.some((one) => one.name === "ai.ask" && one.decision === "allowed");
  return (
    <>
      <If when={props.tool.permissions?.length}><Group colors={c()}>
        <Each of={props.tool.permissions ?? []} key={(p) => p.name}>{(permission) => <PermissionLine tool={props.tool} permission={permission()} colors={c()} />}</Each>
        <If when={asks()}>
          <Line colors={c()} title={t("card.whichAi")} note={linkFor(props.tool.id)?.name ?? t("ai.nothing")}><Button colors={c()} title={t("card.change")} label={`${t("card.change")}，${t("card.whichAi")}`} onPress={() => openMain("ai")} /></Line>
        </If>
      </Group></If>
      <Text style={{ fontSize: 12, lineHeight: 18, color: c().sub }}>{t("card.permissionsNote")}</Text>
      <If when={props.tool.abilities?.length}>
        <Heading colors={c()}>{t("card.forAi")}</Heading>
        <Group colors={c()}>
          <Each of={props.tool.abilities!} key={(one) => one.id}>
            {(one) => <Line colors={c()} title={one().title} note={[effectText(one()), guestsFor(`${props.tool.id}/${one().id}`).join(t("guide.and")) || t("card.noAi")].join(t("guide.and"))} />}
          </Each>
          <Line colors={c()} title={t("card.whoCan")}><Button colors={c()} title={t("card.change")} label={`${t("card.change")}，${t("card.whoCan")}`} onPress={() => openMain("ai", undefined, "ai.door")} /></Line>
        </Group>
      </If>
    </>
  );
}

/** 有新版：直接换上；多要权限的，先到安装页看清楚。 */
export function UpdateLine(props: { offer: Offer }) {
  const colors = Look();
  const failed = signal("");
  const go = async () => {
    failed.set("");
    try {
      if (props.offer.extra.length) await openInstall([await during(props.offer.id, () => fetchOffer(props.offer))]);
      else await update(props.offer);
    } catch (error) {
      failed.set(reasonOf(error));
    }
  };
  return (
    <Line colors={colors()} title={t("market.newVersion", { version: props.offer.version })} note={failed() || (props.offer.extra.length ? t("market.extra", { names: props.offer.extra.map(permissionName).join(t("guide.and")) }) : undefined)}>
      <Button colors={colors()} title={t(isBusy(props.offer.id) ? "market.loading" : "market.update")} onPress={() => void (isBusy(props.offer.id) || go())} />
    </Line>
  );
}
