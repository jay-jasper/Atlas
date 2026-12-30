// 概览：怎么打开 Atlas、要处理的事、正在忙的、装着的工具、还能装什么。
import { Shell } from "atlas-native";
import { type JSX, Scroll, Text, View } from "nsh";
import { hotkeyTroubles } from "../hotkeys";
import { offers, updates } from "../market";
import { asks, brokenReason, pausedTools, resume, troubleOf, working } from "../runner";
import { shortcut, shortcutTaken } from "../settings";
import { colors, isPlain, pageColors } from "../state";
import { t } from "../text";
import { alpha } from "../theme";
import { usedCount } from "../search";
import { mainOf, seen, type Tool, toolOf, tools } from "../tools";
import { restartToUpdate, updateState } from "../update";
import { NEEDS, openGuide } from "./AccessibilityGuide";
import type { MainProps, Page } from "./Main";
import { PageBar } from "./Main";
import { Busy } from "./MenuBar";
import { accent, Button, edge, Empty, Group, Keys, Pill, Symbol } from "./parts";
import { installing } from "./Install";
import { AskAll } from "./Permissions";
import { Badge } from "./RowIcon";
import { OfferRow } from "./Store";
import { Texture } from "./Texture";

/** 最多先摆几个，别的在“工具”页。 */
const MOST = 12;
interface Go { go: (page: Page, tool?: string) => void }

export function Overview(props: MainProps & Go) {
  /** 官方的里挑几个没装的，每类一个，免得全是同一类。 */
  const more = () => {
    const seen = new Set<string>();
    return offers().filter((offer) => !offer.installed && offer.official && !seen.has(offer.category) && seen.add(offer.category)).slice(0, 6);
  };
  /** 用得多的在前。 */
  const mine = () => {
    const uses = (tool: Tool) => seen(tool).reduce((sum, c) => sum + usedCount(c.id), 0);
    return tools().filter((tool) => tool.enabled && !tool.problem).sort((a, b) => uses(b) - uses(a));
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
          <If when={mine().length} else={
            <Empty colors={pageColors()} symbol="shippingbox" title={t("empty.title")} note={t("overview.empty")}>
              <Pill colors={pageColors()} strong title={t("market.open")} onPress={() => props.go("store")} />
            </Empty>
          }>
            <Part title={t("overview.mine")} action={t("overview.manage")} press={() => props.go("tools")}>
              <View style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(228px, 1fr))", gap: 10 }}>
                <Each of={mine().slice(0, MOST)} key={(tool) => tool.id}>{(tool) => <Mine tool={tool()} run={props.run} go={props.go} />}</Each>
              </View>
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

/** 装着的一个：点它就打开，右边的小按钮去管它。 */
function Mine(props: Go & { tool: Tool; run: MainProps["run"] }) {
  const c = pageColors;
  const main = () => mainOf(props.tool);
  return (
    <View style={{ height: 64, borderRadius: 14, flexDirection: "row", alignItems: "center", backgroundColor: c().water, boxShadow: edge() }}>
      <View
        role="button"
        accessibilityLabel={props.tool.name}
        onPress={() => (main() ? props.run(main()!.id) : props.go("tools", props.tool.id))}
        hoverStyle={{ backgroundColor: c().shore }}
        activeStyle={{ opacity: 0.7 }}
        style={{ flex: 1, minWidth: 0, height: 64, paddingLeft: 12, paddingRight: 6, gap: 12, borderRadius: 14, flexDirection: "row", alignItems: "center" }}
      >
        <Badge size={38} color={props.tool} />
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={{ fontSize: 13, fontWeight: 600, numberOfLines: 1, color: c().text }}>{props.tool.name}</Text>
          <If when={main()?.hotkey} else={<Text style={{ fontSize: 12, numberOfLines: 1, color: c().sub }}>{props.tool.summary ?? ""}</Text>}>
            {(keys) => <View style={{ flexDirection: "row" }}><Keys keys={keys()} colors={c()} /></View>}
          </If>
        </View>
      </View>
      <View role="button" accessibilityLabel={t("overview.manageOne", { name: props.tool.name })} onPress={() => props.go("tools", props.tool.id)} hoverStyle={{ backgroundColor: c().selected }} style={{ width: 28, height: 28, marginRight: 8, borderRadius: 14, alignItems: "center", justifyContent: "center" }}>
        <Symbol name="slider.horizontal.3" size={12} color={c().sub} or="⋯" />
      </View>
    </View>
  );
}

/** 最上面一条：打开 Atlas 的键，和点了就出来的搜索框。换了主题马上看得到。 */
function Hero(props: MainProps & Go) {
  const plain = () => isPlain();
  const ink = () => (plain() ? pageColors() : colors());
  return (
    <View
      style={{
        height: 124, paddingHorizontal: 26, gap: 22, borderRadius: 20, overflow: "hidden", flexDirection: "row", alignItems: "center",
        backgroundColor: plain() ? pageColors().water : colors().panel,
        backgroundImage: plain() ? `linear-gradient(120deg, ${alpha(accent(), 0.08)}, ${alpha(accent(), 0.28)})` : `linear-gradient(120deg, ${colors().panel}, ${colors().selected})`,
      }}
    >
      <If when={!plain()}><Texture /></If>
      <Keys keys={shortcut()} colors={{ ...ink(), land: plain() ? pageColors().land : colors().panel }} big />
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={{ fontSize: 16, fontWeight: 700, color: ink().text }}>{t("overview.hero")}</Text>
        <View role="button" onPress={() => props.go("shortcuts")} hoverStyle={{ opacity: 0.7 }} style={{ alignSelf: "flex-start" }}>
          <Text style={{ fontSize: 13, color: ink().sub, textDecorationLine: "underline" }}>{t("overview.change")}</Text>
        </View>
      </View>
      <View
        role="button"
        accessibilityLabel={t("overview.try")}
        onPress={props.search}
        hoverStyle={{ opacity: 0.88 }}
        activeStyle={{ opacity: 0.7 }}
        style={{ width: 268, height: 46, paddingHorizontal: 16, gap: 10, borderRadius: 14, flexDirection: "row", alignItems: "center", backgroundColor: plain() ? pageColors().land : colors().panel, boxShadow: `0 0 0 1px ${alpha(ink().text, 0.08)}, 0 6px 18px rgba(0, 0, 0, 0.12)` }}
      >
        <Symbol name="magnifyingglass" size={14} color={ink().sub} />
        <Text style={{ flex: 1, fontSize: 14, numberOfLines: 1, color: ink().sub }}>{t("menubar.search")}</Text>
      </View>
    </View>
  );
}

/** 要用户处理的事，没有就什么都不显示。 */
function Attention(props: Go) {
  const c = pageColors;
  const clashes = () => hotkeyTroubles() + Number(shortcutTaken());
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
