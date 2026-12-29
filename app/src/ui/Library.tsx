// 装着的工具：左边挑一个，右边是 Atlas 替它管的。样子和设置在工具自己的窗口里。
import { computed, Scroll, type ScrollRef, signal, Text, View } from "nsh";
import { Input, TitleBar } from "nsh/base";
import { barTools, canBar } from "../bar";
import { CATEGORIES, type CategoryId, shadesOf } from "../categories";
import { updates } from "../market";
import { brokenReason, configure, troubleOf } from "../runner";
import { pageColors } from "../state";
import { t } from "../text";
import { alpha } from "../theme";
import { hasSettings, mainOf, type Tool, toolOf, tools } from "../tools";
import { sourceName } from "./Install";
import { BAR } from "./Main";
import { Choice, Empty, fieldStyle, Pill, Toggle } from "./parts";
import { Badge } from "./RowIcon";
import { Card, enable } from "./ToolCard";

const LIST = 288;
/** 一行、一个类别名多高。 */
const ROW = 41;
const HEAD = 30;
type Show = "all" | "on" | "off" | "bar" | CategoryId;

const picked = signal<string | null>(null);
export const pick = (tool: string) => picked.set(tool);

export function Library(props: { run: (command: string) => void; store: () => void }) {
  const c = pageColors;
  const text = signal("");
  const show = signal<Show>("all");
  const found = computed(() => {
    const wanted = text().trim().toLowerCase();
    const at = show();
    return tools().filter((tool) =>
      (at === "all" || (at === "on" ? tool.enabled : at === "off" ? !tool.enabled : at === "bar" ? canBar(tool) : tool.category === at)) &&
      (!wanted || [tool.name, tool.summary ?? "", ...tool.commands.map((one) => one.title)].some((word) => word.toLowerCase().includes(wanted))));
  });
  /** 按类别排好，每类第一个上面写类别。 */
  const rows = computed(() => {
    const order = Object.keys(CATEGORIES);
    const sorted = [...found()].sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category) || a.name.localeCompare(b.name));
    return sorted.map((tool, i) => ({ tool, head: sorted[i - 1]?.category !== tool.category }));
  });
  let list: ScrollRef | undefined;
  // 从别处点过来的，可能在很下面
  setTimeout(() => {
    const at = rows().findIndex((row) => row.tool.id === picked());
    const y = at * ROW + rows().slice(0, at + 1).filter((row) => row.head).length * HEAD;
    if (y > 360) list?.scrollTo({ y: y - 200, animated: false });
  }, 0);
  const current = () => toolOf(picked() ?? "") ?? rows()[0]?.tool;
  const shows = () => [
    { value: "all" as Show, title: t("tools.all") }, { value: "on" as Show, title: t("tools.on") }, { value: "off" as Show, title: t("tool.off") },
    ...(barTools().length ? [{ value: "bar" as Show, title: t("tools.bar") }] : []),
    ...(Object.keys(CATEGORIES) as CategoryId[]).filter((id) => tools().some((tool) => tool.category === id)).map((id) => ({ value: id as Show, title: t(`category.${id}`) })),
  ];
  return (
    <If when={tools().length} else={
      <>
        <TitleBar style={{ height: BAR }} />
        <Empty colors={c()} symbol="shippingbox" title={t("empty.title")} note={t("overview.empty")}>
          <Pill colors={c()} strong title={t("market.open")} onPress={props.store} />
        </Empty>
      </>
    }>
      <View style={{ flex: 1, flexDirection: "row" }}>
        <View style={{ width: LIST, borderRightWidth: 1, borderColor: alpha(c().text, 0.08) }}>
          <TitleBar style={{ height: BAR, paddingLeft: 20, paddingRight: 14, gap: 8, alignItems: "center" }}>
            <Text role="header" style={{ fontSize: 20, fontWeight: 700, color: c().text }}>{t("main.tools")}</Text>
            <Text style={{ flex: 1, fontSize: 13, color: c().sub }}>{String(found().length)}</Text>
            <Choice colors={c()} label={t("tools.show")} value={show()} options={shows()} onChange={(next) => show.set(next)} />
          </TitleBar>
          <View style={{ paddingHorizontal: 14, paddingBottom: 8 }}>
            <Input
              autoCorrect={false}
              accessibilityLabel={t("tools.find")}
              placeholder={t("tools.find")}
              value={text()}
              onChange={({ value }) => text.set(value)}
              style={{ ...fieldStyle(c()), height: 30, borderRadius: 9, paddingHorizontal: 10, borderWidth: 0, placeholderColor: c().sub }}
            />
          </View>
          <Scroll ref={(node) => (list = node)} role="listbox" accessibilityLabel={t("main.tools")} style={{ flex: 1 }}>
            <View style={{ paddingHorizontal: 10, paddingBottom: 14, gap: 1 }}>
              <Each of={rows()} key={(row) => row.tool.id}>
                {(row) => (
                  <>
                    <If when={row().head}>
                      <Text role="header" style={{ marginTop: 12, marginBottom: 4, paddingHorizontal: 10, fontSize: 11, fontWeight: 600, color: c().sub }}>{t(`category.${row().tool.category}`)}</Text>
                    </If>
                    <Row tool={row().tool} on={current()?.id === row().tool.id} />
                  </>
                )}
              </Each>
              <If when={!rows().length}>
                <Text style={{ padding: 12, fontSize: 13, color: c().sub }}>{text().trim() ? t("search.none", { text: text().trim() }) : t("tools.none")}</Text>
              </If>
            </View>
          </Scroll>
        </View>
        <Each of={current() ? [current()!.id] : []} key={(id) => id}>
          {(id) => <If when={toolOf(id())}>{(tool) => <Detail tool={tool()} run={props.run} />}</If>}
        </Each>
      </View>
    </If>
  );
}

function Row(props: { tool: Tool; on: boolean }) {
  const c = pageColors;
  const wrong = () => props.tool.enabled && (props.tool.problem || brokenReason(props.tool.id) || troubleOf(props.tool.id));
  const says = () => (wrong() ? t("tools.wrong") : !props.tool.enabled ? t("tool.off") : updates().some((offer) => offer.id === props.tool.id) ? t("market.update") : "");
  return (
    <View
      role="option"
      accessibilityLabel={says() ? `${props.tool.name}，${says()}` : props.tool.name}
      accessibilityState={{ selected: props.on }}
      onPress={() => pick(props.tool.id)}
      hoverStyle={props.on ? undefined : { backgroundColor: c().selected }}
      style={{ height: 40, paddingHorizontal: 10, gap: 10, borderRadius: 10, flexDirection: "row", alignItems: "center", backgroundColor: props.on ? c().water : "transparent", boxShadow: props.on ? "0 1px 3px rgba(0, 0, 0, 0.10)" : "none" }}
    >
      <Badge size={26} color={props.tool} off={!props.tool.enabled} />
      <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, fontWeight: props.on ? 600 : 400, color: props.tool.enabled ? c().text : c().sub }}>{props.tool.name}</Text>
      <Text style={{ fontSize: 11, color: wrong() ? "#D1600A" : c().sub }}>{says()}</Text>
    </View>
  );
}

function Detail(props: { tool: Tool; run: (command: string) => void }) {
  const c = pageColors;
  const facts = () => [t(`category.${props.tool.category}`), sourceName(props.tool), props.tool.version && t("card.version", { version: props.tool.version })].filter(Boolean).join("，");
  return (
    <Scroll style={{ flex: 1 }}>
      {/* 头上一片这个工具自己的颜色，往下淡掉 */}
      <View style={{ backgroundImage: `linear-gradient(${alpha(shadesOf(props.tool)[0], 0.22)}, ${alpha(shadesOf(props.tool)[0], 0)})` }}>
        <TitleBar style={{ height: BAR - 20 }} />
        <View style={{ paddingHorizontal: 28, paddingBottom: 20, gap: 18, flexDirection: "row", alignItems: "center" }}>
          <Badge size={72} color={props.tool} off={!props.tool.enabled} />
          <View style={{ flex: 1, gap: 4 }}>
            <Text role="header" style={{ fontSize: 22, fontWeight: 700, color: c().text }}>{props.tool.name}</Text>
            <Text style={{ fontSize: 13, lineHeight: 19, color: c().text }}>{props.tool.summary ?? ""}</Text>
            <Text style={{ fontSize: 12, color: c().sub }}>{facts()}</Text>
            <If when={props.tool.enabled && !props.tool.problem}>
              <View style={{ marginTop: 10, flexDirection: "row", gap: 8 }}>
                <If when={mainOf(props.tool)}>
                  {(command) => <Pill colors={c()} strong title={command().mode !== "action" ? t("action.open") : command().title} label={command().title} onPress={() => props.run(command().id)} />}
                </If>
                <If when={hasSettings(props.tool)}><Pill colors={c()} title={t("card.open")} onPress={() => configure(props.tool.id)} /></If>
              </View>
            </If>
          </View>
          <Toggle label={t("card.enabled")} on={props.tool.enabled} onChange={(on) => void enable(props.tool, on)} />
        </View>
      </View>
      <View style={{ paddingHorizontal: 8, paddingBottom: 24 }}><Card tool={props.tool} bare gone={() => picked.set(null)} /></View>
    </Scroll>
  );
}
