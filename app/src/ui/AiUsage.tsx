// “AI”页的“谁在用”和“用量”。
import { Ai } from "atlas-native";
import { resource, signal, Text, View } from "nsh";
import { ai, linkOf, loadAi } from "../ai";
import { decide } from "../runner";
import { pageColors } from "../state";
import { t } from "../text";
import { alpha } from "../theme";
import { type Tool, toolOf, tools } from "../tools";
import { Note } from "./AiParts";
import { accent, Choice, Empty, Group, Line, Segments } from "./parts";
import { Sure } from "./Pref";
import { Badge } from "./RowIcon";

export const askers = () => tools().filter((tool) => tool.permissions?.some((one) => one.name === "ai.ask"));

export function Who() {
  return (
    <If when={askers().length} else={<Empty colors={pageColors()} symbol="sparkles" title={t("ai.nobody")} note={t("ai.nobodyNote")} />}>
      <Note>{t("ai.whoNote")}</Note>
      <Group colors={pageColors()}><Each of={askers()} key={(tool) => tool.id}>{(tool) => <Asker tool={tool()} />}</Each></Group>
    </If>
  );
}

type Allow = "no" | "using" | "always";
/** 一个工具：准不准问、用哪家、问了几次。和工具自己设置里的是同一份。 */
function Asker(props: { tool: Tool }) {
  const id = () => props.tool.id;
  const fixed = () => linkOf(ai().picks[id()]?.link)?.id ?? "";
  const now = (): Allow => (props.tool.permissions?.find((one) => one.name === "ai.ask")?.decision !== "allowed" ? "no" : ai().picks[id()]?.background ? "always" : "using");
  const set = async (next: Allow) => {
    if ((next === "no") !== (now() === "no")) decide({ tool: id(), permission: "ai.ask" }, next !== "no");
    await Ai.background(id(), next === "always");
    await loadAi();
  };
  return (
    <Line colors={pageColors()} icon={<Badge size={26} color={props.tool} />} title={props.tool.name} note={t("ai.week", { count: ai().week[id()] ?? 0 })}>
      <If when={now() !== "no"}>
        <Choice colors={pageColors()} label={t("ai.uses", { name: props.tool.name })} value={fixed()} options={[{ value: "", title: t("ai.follow") }, ...ai().links.map((one) => ({ value: one.id, title: one.name }))]} onChange={(link) => void Ai.pick(id(), link || null).then(loadAi)} />
      </If>
      <Choice colors={pageColors()} label={t("ai.allow", { name: props.tool.name })} value={now()} options={[{ value: "no", title: t("ai.allow.no") }, { value: "using", title: t("ai.allow.using") }, { value: "always", title: t("ai.allow.always") }]} onChange={(next) => void set(next)} />
    </Line>
  );
}

interface Used { day: string; tool: string; link: string; model: string; count: number; failed: number; sent: number; got: number; cost: number | null }
const short = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
const sum = (all: Used[], of: (one: Used) => number) => all.reduce((now, one) => now + of(one), 0);

/** 只有次数和 token。对方自己报了花费才写钱，不估。 */
export function Usage() {
  const days = signal("7");
  const by = signal<"link" | "tool">("link");
  const round = signal(0);
  const all = resource(() => [days(), round(), ai().week] as const, ([n]) => Ai.usage(Number(n)).then((rows) => rows as unknown as Used[], () => [] as Used[]));
  const rows = () => all() ?? [];
  const groups = () => {
    const found = new Map<string, Used[]>();
    for (const one of rows()) {
      const key = by() === "tool" ? one.tool : `${one.link} ${one.model}`;
      found.set(key, [...(found.get(key) ?? []), one]);
    }
    return [...found].map(([key, of]) => ({ key: `${by()} ${key}`, of })).sort((a, b) => sum(b.of, (one) => one.count) - sum(a.of, (one) => one.count));
  };
  const bars = () => {
    const today = new Date();
    return Array.from({ length: Number(days()) }, (_, i) => {
      const at = new Date(today.getFullYear(), today.getMonth(), today.getDate() - Number(days()) + 1 + i);
      const day = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
      return { day, short: `${at.getMonth() + 1}/${at.getDate()}`, count: sum(rows().filter((one) => one.day === day), (one) => one.count) };
    });
  };
  const week = () => days() === "7";
  const most = () => Math.max(1, ...bars().map((one) => one.count));
  const nameOf = (one: Used) => (by() === "link" ? (linkOf(one.link)?.name ?? t("ai.gone")) : one.tool ? (toolOf(one.tool)?.name ?? t("ai.goneTool")) : t("ai.byAtlas"));
  const small = () => ({ fontSize: 11, fontVariant: ["tabular-nums" as const], color: pageColors().sub });
  return (
    <>
      <Group colors={pageColors()}>
        <Line colors={pageColors()} find="ai.usage" title={t("ai.times", { count: sum(rows(), (one) => one.count) })} note={t("ai.tokens", { sent: short(sum(rows(), (one) => one.sent)), got: short(sum(rows(), (one) => one.got)) })}>
          <Choice colors={pageColors()} label={t("ai.usage")} value={days()} options={["7", "30", "90"].map((value) => ({ value, title: t("ai.days", { count: value }) }))} onChange={(next) => days.set(next)} />
          <If when={rows().length}><Sure title={t("ai.clear")} ask={t("ai.clearSure")} run={() => Ai.clearUsage().then(loadAi).then(() => round.update((n) => n + 1))} /></If>
        </Line>
        <View accessible accessibilityLabel={bars().filter((one) => one.count).map((one) => `${one.day} ${one.count}`).join("，")} style={{ height: 136, paddingHorizontal: 16, paddingVertical: 12, gap: week() ? 12 : 2, flexDirection: "row", alignItems: "flex-end" }}>
          <Each of={bars()} key={(one) => one.day}>
            {(one) => (
              <View style={{ flex: 1, gap: 5, alignItems: "center" }}>
                <If when={week() && one().count}><Text style={small()}>{String(one().count)}</Text></If>
                <View style={{ width: "100%", maxWidth: 46, height: one().count ? 4 + (72 * one().count) / most() : 2, borderRadius: week() ? 5 : 1, backgroundColor: one().count ? accent() : alpha(pageColors().text, 0.12) }} />
                <If when={week()}><Text style={small()}>{one().short}</Text></If>
              </View>
            )}
          </Each>
        </View>
      </Group>
      <If when={rows().length}>
        <Segments colors={pageColors()} label={t("ai.usage")} value={by()} options={[{ value: "link", title: t("ai.byLink") }, { value: "tool", title: t("ai.byTool") }]} onChange={(next) => by.set(next)} />
        <Group colors={pageColors()}>
          <Each of={groups()} key={({ key }) => key}>
            {(one) => {
              const first = () => one().of[0]!;
              const cost = () => sum(one().of, (used) => used.cost ?? 0);
              const failed = () => sum(one().of, (used) => used.failed);
              return (
                <Line colors={pageColors()} title={nameOf(first())} note={by() === "link" ? first().model || t("ai.itsOwn") : undefined}>
                  <Text style={{ fontSize: 12, color: pageColors().sub }}>
                    {[t("ai.times", { count: sum(one().of, (used) => used.count) }), ...(failed() ? [t("ai.failed", { count: failed() })] : []), `${short(sum(one().of, (used) => used.sent + used.got))} token`, ...(cost() ? [`$${cost().toFixed(cost() < 1 ? 4 : 2)}`] : [])].join(t("guide.and"))}
                  </Text>
                </Line>
              );
            }}
          </Each>
        </Group>
      </If>
      <Note>{t("ai.usageNote")}</Note>
    </>
  );
}
