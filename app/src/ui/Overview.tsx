// 概览：用户自己的面板长什么样、要处理的事、正在忙的、常用命令、还能装什么。
import { Shell } from "atlas-native";
import { type JSX, Scroll, Text, View } from "nsh";
import { hotkeyProblem } from "../hotkeys";
import { type Offer, offerIcon, offers, updates } from "../market";
import { asks, brokenReason, pausedTools, resume, troubleOf, working } from "../runner";
import { shortcut, shortcutTaken } from "../settings";
import { colors, isPlain, pageColors } from "../state";
import { t } from "../text";
import { alpha } from "../theme";
import { commands, quickCommands, toolOf, tools } from "../tools";
import { restartToUpdate, updateState } from "../update";
import { NEEDS, openGuide } from "./AccessibilityGuide";
import type { MainProps, Page } from "./Main";
import { PageBar } from "./Main";
import { Busy } from "./MenuBar";
import { accent, Button, edge, Empty, Group, Keys, Pill, Symbol } from "./parts";
import { KeyBoard, withKeys } from "./KeyBoard";
import { installing } from "./Install";
import { AskAll } from "./Permissions";
import { Badge } from "./RowIcon";
import { unfold } from "./Shortcuts";
import { OfferRow } from "./Store";
import { Texture } from "./Texture";

interface Go { go: (page: Page, tool?: string) => void }

export function Overview(props: MainProps & Go) {
  /** 官方的里挑几个没装的，每类一个，免得全是同一类。 */
  const more = () => {
    const seen = new Set<string>();
    return offers().filter((offer) => !offer.installed && offer.official && !seen.has(offer.category) && seen.add(offer.category)).slice(0, 6);
  };
  return (
    <>
      <PageBar title={t("main.overview")} note={t("home.count", { count: tools().length })} />
      <Scroll style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 28, paddingTop: 4, paddingBottom: 32, gap: 26 }}>
          <Hero {...props} />
          <Attention go={props.go} />
          <If when={working().length}>
            <Part title={t("overview.busy")}>
              <Each of={working()} key={(one) => `${one.tool} ${one.id}`}>
                {(one) => <Busy one={one()} press={() => (one().command ? props.run(`${one().tool}/${one().command}`, one().input) : props.go("tools", one().tool))} />}
              </Each>
            </Part>
          </If>
          <If when={quickCommands().length} else={
            <Empty colors={pageColors()} symbol="shippingbox" title={t("empty.title")} note={t("overview.empty")}>
              <Pill colors={pageColors()} strong title={t("market.open")} onPress={() => props.go("store")} />
            </Empty>
          }>
            <Part title={t("overview.quick")} action={t("overview.allTools")} press={() => props.go("tools")}>
              <View style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(228px, 1fr))", gap: 10 }}>
                <Each of={quickCommands().slice(0, 9)} key={(command) => command.id}>
                  {(command) => (
                    <View
                      role="button"
                      accessibilityLabel={command().title}
                      onPress={() => props.run(command().id)}
                      hoverStyle={{ backgroundColor: pageColors().shore }}
                      activeStyle={{ opacity: 0.7 }}
                      style={{ height: 60, paddingHorizontal: 12, gap: 12, borderRadius: 14, flexDirection: "row", alignItems: "center", backgroundColor: pageColors().water, boxShadow: edge() }}
                    >
                      <Badge size={36} color={command().tool} icon={command().icon} />
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text style={{ fontSize: 13, fontWeight: 600, numberOfLines: 1, color: pageColors().text }}>{command().title}</Text>
                        <Text style={{ fontSize: 12, numberOfLines: 1, color: pageColors().sub }}>{command().title === command().tool.name ? (command().tool.summary ?? "") : command().tool.name}</Text>
                      </View>
                      <If when={command().hotkey}>{(keys) => <Keys keys={keys()} colors={pageColors()} />}</If>
                    </View>
                  )}
                </Each>
              </View>
            </Part>
          </If>
          <If when={withKeys().length}>
            <Part title={t("main.shortcuts")} action={t("overview.allKeys")} press={() => props.go("shortcuts")}>
              <KeyBoard all={(tool) => { unfold(tool); props.go("shortcuts"); }} />
            </Part>
          </If>
          <If when={more().length}>
            <Part title={t("overview.more")} action={t("market.open")} press={() => props.go("store")}>
              <View style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", columnGap: 20 }}>
                <Each of={more()} key={(offer) => offer.id}>{(offer) => <OfferRow offer={offer()} look={(id) => props.go("store", id)} open={(tool) => props.go("tools", tool)} />}</Each>
              </View>
            </Part>
          </If>
        </View>
      </Scroll>
    </>
  );
}

function Part(props: { title: string; action?: string; press?: () => void; children?: JSX.Element }) {
  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <Text role="header" style={{ flex: 1, fontSize: 15, fontWeight: 600, color: pageColors().text }}>{props.title}</Text>
        <If when={props.action}>
          {(action) => (
            <View role="button" onPress={props.press} hoverStyle={{ opacity: 0.7 }} style={{ height: 28, justifyContent: "center" }}>
              <Text style={{ fontSize: 13, fontWeight: 500, color: accent() }}>{action()}</Text>
            </View>
          )}
        </If>
      </View>
      {props.children}
    </View>
  );
}

/** 最上面的大块：左边是打开 Atlas 的键，右边是用户自己那块面板的样子，换了主题马上看得到。 */
function Hero(props: MainProps & Go) {
  const plain = () => isPlain();
  const ink = () => (plain() ? pageColors() : colors());
  /** 装得少的时候，用能装的补满。 */
  const tiles = () => [
    ...quickCommands().map((c) => ({ id: c.id, color: c.tool as Pick<Offer, "color" | "category">, icon: c.icon })),
    ...offers().filter((offer) => !offer.installed).map((offer) => ({ id: offer.id, color: offer as Pick<Offer, "color" | "category">, icon: offerIcon(offer) })),
  ].slice(0, 12);
  return (
    <View
      style={{
        height: 228, borderRadius: 22, overflow: "hidden",
        backgroundColor: plain() ? pageColors().water : colors().panel,
        backgroundImage: plain() ? `linear-gradient(120deg, ${alpha(accent(), 0.1)}, ${alpha(accent(), 0.34)})` : `linear-gradient(120deg, ${colors().panel}, ${colors().selected})`,
      }}
    >
      <If when={!plain()}><Texture /></If>
      <View style={{ position: "absolute", left: 28, top: 0, bottom: 0, width: 270, justifyContent: "center", gap: 16 }}>
        <Keys keys={shortcut()} colors={{ ...ink(), land: plain() ? pageColors().land : colors().panel }} big />
        <View style={{ gap: 4 }}>
          <Text style={{ fontSize: 17, fontWeight: 700, color: ink().text }}>{t("overview.hero")}</Text>
          <Text style={{ fontSize: 13, lineHeight: 19, color: ink().sub }}>{t("overview.heroNote")}</Text>
        </View>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Pill colors={ink()} strong title={t("overview.try")} onPress={props.search} />
          <Pill colors={ink()} title={t("overview.change")} onPress={() => props.go("shortcuts")} />
        </View>
      </View>
      <View
        accessible={false}
        style={{
          position: "absolute", left: 330, right: 28, top: 34, height: 240, paddingHorizontal: 16, paddingTop: 14, gap: 16, borderRadius: 18, overflow: "hidden", pointerEvents: "none",
          backgroundColor: colors().panel, boxShadow: "0 12px 36px rgba(0, 0, 0, 0.22)",
        }}
      >
        <View style={{ height: 26, gap: 9, flexDirection: "row", alignItems: "center" }}>
          <Symbol name="magnifyingglass" size={14} color={colors().sub} />
          <Text style={{ flex: 1, fontSize: 14, numberOfLines: 1, color: colors().sub }}>{t("menubar.search")}</Text>
        </View>
        <View style={{ height: 160, overflow: "hidden", flexDirection: "row", flexWrap: "wrap", gap: 18 }}>
          <Each of={tiles()} key={(tile) => tile.id}>{(tile) => <Badge size={46} color={tile().color} icon={tile().icon} />}</Each>
        </View>
      </View>
    </View>
  );
}

/** 要用户处理的事，没有就什么都不显示。 */
function Attention(props: Go) {
  const c = pageColors;
  const clashes = () => [...commands().keys()].filter(hotkeyProblem).length + Number(shortcutTaken());
  const broken = () => tools().filter((tool) => tool.enabled && (tool.problem || brokenReason(tool.id) || troubleOf(tool.id)));
  const locked = () => tools().some((tool) => tool.enabled && tool.permissions?.some((p) => NEEDS.includes(p.name) && p.decision === "allowed")) && Shell.accessibility() === "none";
  const asked = () => asks().some((ask) => !installing(ask.tool));
  const rows = () => [
    ...(updateState() === "ready" ? [{ id: "atlas", symbol: "arrow.down.circle.fill", title: t("overview.atlasReady"), note: "", button: t("update.restart"), run: () => void restartToUpdate() }] : []),
    ...(locked() ? [{ id: "access", symbol: "hand.raised.fill", title: t("overview.locked"), note: t("overview.lockedNote"), button: t("tool.allow"), run: openGuide }] : []),
    ...(clashes() ? [{ id: "keys", symbol: "keyboard.fill", title: t("overview.clash", { count: clashes() }), note: "", button: t("overview.look"), run: () => props.go("shortcuts") }] : []),
    ...(updates().length ? [{ id: "updates", symbol: "arrow.triangle.2.circlepath", title: t("market.count", { count: updates().length }), note: "", button: t("overview.look"), run: () => props.go("store") }] : []),
    ...pausedTools().map((id) => ({ id: `safe ${id}`, symbol: "pause.circle.fill", title: t("overview.stopped", { name: toolOf(id)?.name ?? id }), note: t("safe.title"), button: t("safe.start", { name: toolOf(id)?.name ?? "" }), run: () => resume(id) })),
    ...broken().map((tool) => ({ id: tool.id, symbol: "exclamationmark.triangle.fill", title: tool.name, note: tool.problem ? t(tool.problem.key, { detail: tool.problem.detail }) : (troubleOf(tool.id) ?? t("tool.silent", { tool: tool.name })), button: t("overview.look"), run: () => props.go("tools", tool.id) })),
  ];
  return (
    <If when={rows().length || asked()}>
      <Part title={t("overview.attention")}>
        <If when={asked()}><Group colors={c()}><AskAll colors={c()} except={installing} /></Group></If>
        <If when={rows().length}>
          <Group colors={c()}>
            <Each of={rows()} key={(row) => row.id}>
              {(row) => (
                <View style={{ minHeight: 52, marginLeft: 14, paddingRight: 14, paddingVertical: 8, gap: 12, flexDirection: "row", alignItems: "center", borderBottomWidth: 1, borderColor: alpha(c().text, 0.08) }}>
                  <View style={{ width: 24, alignItems: "center" }}><Symbol name={row().symbol} size={17} color="#E07A10" /></View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={{ fontSize: 13, fontWeight: 500, color: c().text }}>{row().title}</Text>
                    <If when={row().note}><Text style={{ fontSize: 12, color: c().sub }}>{row().note}</Text></If>
                  </View>
                  <Button colors={c()} title={row().button} label={`${row().button}，${row().title}`} onPress={row().run} />
                </View>
              )}
            </Each>
          </Group>
        </If>
      </Part>
    </If>
  );
}
