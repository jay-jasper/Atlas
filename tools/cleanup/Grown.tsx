// “什么变大了”：这次量的和以前记下的比，变大最多的在最前面。点一行去看它是什么、去哪清。
import { accent, Act, fade, Nothing, page, say, Segments, Symbol } from "atlas-sdk";
import { computed, keymap, Scroll, signal, Text, View } from "nsh";
import { sizeText } from "../shared/units";
import type { Found } from "./data";
import { type Change, changes, momentOf, NOTABLE, pastOf, type Since } from "./growth";
import { kinds } from "./Inside";
import { found, memory, memoryTrouble, openData, scan, stopScan, unpacker } from "./store";

const small = () => ({ fontSize: 12, lineHeight: 17, color: page().sub }) as const;

export function Grown(props: { open: (item: Found) => void }) {
  const since = signal<Since>("last");
  openData();
  const now = () => scan();
  const going = () => now()?.state === "going";
  const past = computed(() => (now() ? pastOf(memory().all, since(), now()!.began, now()!.edition) : undefined));
  const all = computed(() => (past() ? changes(found(), past()!, now()!.access, memory().salt) : undefined));
  const most = () => Math.max(1, ...[...(all()?.grown ?? []), ...(all()?.shrunk ?? [])].map((one) => Math.abs(one.by)));
  keymap.bind("mod+r", () => { if (!going()) void unpacker.start(); }, { when: "always", scope: "window" });
  const oldest = () => memory().all.filter((one) => one.at < (now()?.began ?? 0)).at(-1);
  const head = () => {
    const [first] = all()?.grown ?? [];
    // 名字可能很长，数字放前面才不会被截掉
    if (first) return say(`${sizeText(first.by)} 多在“${first.item.name}”`, `${sizeText(first.by)} more in “${first.item.name}”`);
    if (going()) return say("正在量…", "Measuring…");
    return all() ? say("没有明显变大的", "Nothing grew much") : say("什么变大了", "What grew");
  };
  const note = () => {
    const [grown, step] = [all()?.grown ?? [], going() ? say(`正在量，看了 ${now()!.steps} 处，一共 ${now()!.count} 处`, `Measuring, ${now()!.steps} of ${now()!.count} places checked`) : now()?.state === "stopped" ? say("没有量完，只比了量到的", "Stopped early, so only what was measured is compared") : ""];
    const total = grown.length > 1 ? say(`变大的加起来 ${sizeText(grown.reduce((sum, one) => sum + one.by, 0))}`, `${sizeText(grown.reduce((sum, one) => sum + one.by, 0))} of growth in all`) : "";
    return [past() ? say(`和${momentOf(past()!.at)}那次比`, `Compared with ${momentOf(past()!.at)}`) : "", step || total].filter(Boolean).join(say("，", ". "));
  };
  const rest = () => {
    const { unsure, same } = all()!;
    return [
      same ? say(`另外 ${same} 项变化不到 ${sizeText(NOTABLE)}。`, `${same} more changed by less than ${sizeText(NOTABLE)}.`) : "",
      unsure ? say(`${unsure} 项那次没量到，或者那次能看的地方不一样，没法比，没算进来。`, `${unsure} couldn’t be compared, because they weren’t measured last time or a different part was visible.`) : "",
    ].filter(Boolean).join(say("", " "));
  };
  return (
    <View style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: 26, paddingTop: 4, paddingBottom: 16, gap: 12, flexDirection: "row", alignItems: "center" }}>
        <View style={{ flex: 1, gap: 3 }}>
          <Text role="header" style={{ fontSize: 22, lineHeight: 28, fontWeight: 700, numberOfLines: 1, color: page().text }}>{head()}</Text>
          <Text accessibilityLiveRegion="polite" style={{ ...small(), numberOfLines: 1, fontVariant: ["tabular-nums"] }}>{note()}</Text>
        </View>
        <Segments label={say("和哪次比", "Compare with")} value={since()} options={[{ value: "last" as Since, title: say("上次", "Last time") }, { value: "week" as Since, title: say("一周前", "A week ago") }, { value: "month" as Since, title: say("一个月前", "A month ago") }]} onChange={since.set} />
        <If when={going()} else={<Act bare symbol="arrow.clockwise" title={say("重新量", "Measure again")} onPress={unpacker.start} />}><Act bare symbol="stop.fill" title={say("停下", "Stop")} onPress={stopScan} /></If>
      </View>
      <View style={{ flex: 1, borderTopWidth: 1, borderColor: page().shore }}>
        <If when={all()} else={<Empty since={since()} oldest={oldest()?.at} />}>
          <Scroll style={{ flex: 1 }}>
            <View style={{ paddingHorizontal: 14, paddingTop: 8, paddingBottom: 26 }}>
              <Each of={all()!.grown} key={(one) => one.item.id}>{(one) => <Line change={one()} most={most()} open={props.open} />}</Each>
              <If when={all()!.shrunk.length}>
                <Text role="header" style={{ marginTop: 14, paddingVertical: 10, paddingHorizontal: 12, fontSize: 14, fontWeight: 700, color: page().text }}>{say("变小了", "Got smaller")}</Text>
                <Each of={all()!.shrunk} key={(one) => one.item.id}>{(one) => <Line change={one()} most={most()} open={props.open} />}</Each>
              </If>
              <Text style={{ paddingHorizontal: 12, paddingTop: 16, ...small() }}>{rest()}</Text>
            </View>
          </Scroll>
        </If>
      </View>
    </View>
  );
}

function Line(props: { change: Change; most: number; open: (item: Found) => void }) {
  const one = () => props.change;
  const more = () => one().by > 0;
  const by = () => `${more() ? "+" : "−"}${sizeText(Math.abs(one().by))}`;
  return (
    <View role="button" accessibilityLabel={`${one().item.name} ${by()}`} onPress={() => props.open(one().item)} hoverStyle={{ backgroundColor: fade(page().text, 0.05) }} style={{ minHeight: 52, paddingHorizontal: 12, gap: 14, borderRadius: 12, flexDirection: "row", alignItems: "center" }}>
      <View style={{ width: 18, alignItems: "center" }}><Symbol name={kinds[one().item.kind]()[0]} size={14} color={more() ? accent() : page().sub} /></View>
      <View style={{ flex: 1, gap: 1 }}>
        <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: 500, numberOfLines: 1, color: page().text }}>{one().item.name}</Text>
        <Text style={{ ...small(), numberOfLines: 1, fontVariant: ["tabular-nums"] }}>{one().before ? say(`从 ${sizeText(one().before)} 到 ${sizeText(one().now)}`, `From ${sizeText(one().before)} to ${sizeText(one().now)}`) : say("那次还没有它", "Wasn’t there last time")}</Text>
      </View>
      <View style={{ width: 160, height: 8, borderRadius: 4, overflow: "hidden", backgroundColor: fade(page().text, 0.07) }}><View style={{ height: 8, width: `${Math.max(2, (100 * Math.abs(one().by)) / props.most)}%`, borderRadius: 4, backgroundColor: more() ? accent() : fade(page().text, 0.3) }} /></View>
      <Text style={{ width: 84, fontSize: 14, fontWeight: 600, textAlign: "right", numberOfLines: 1, fontVariant: ["tabular-nums"], color: more() ? page().text : page().sub }}>{by()}</Text>
      <Symbol name="chevron.right" size={9} />
    </View>
  );
}

/** 没有可比的：说清是头一次，还是没有那么早的，还是记录读不出来。 */
function Empty(props: { since: Since; oldest?: number }) {
  const state = () => scan()?.state;
  const kept = () => say("只记各项的大小和时间，不记文件名，只存在这台电脑上", "Only sizes and times are kept, never file names, and only on this Mac");
  const say3 = (): [string, string, string] => {
    if (memoryTrouble()) return ["exclamationmark.triangle", say("以前的记录读不出来", "Couldn’t read earlier records"), memoryTrouble()];
    if (props.oldest !== undefined) return ["calendar", props.since === "week" ? say("还没有一周前的记录", "No record from a week ago") : props.since === "month" ? say("还没有一个月前的记录", "No record from a month ago") : say("这次量的地方和以前不一样", "Different places were measured this time"), props.since === "last" ? say("工具更新以后要重新记一次，下次就能比", "The tool was updated, so it starts a new record. You can compare next time") : say(`最早的一次是${momentOf(props.oldest)}`.trimEnd(), `The earliest is from ${momentOf(props.oldest)}`)];
    if (state() === "going") return ["chart.line.uptrend.xyaxis", say("第一次量，正在记下各项多大", "First time measuring"), kept()];
    if (state() === "stopped") return ["exclamationmark.triangle", say("没有量完，这次没有记", "Stopped early, so nothing was recorded"), scan()?.problem || say("量完一次，下次才有得比", "Finish measuring once, and next time there’s something to compare")];
    return ["chart.line.uptrend.xyaxis", say("第一次量，还没有可以比的", "First measurement, nothing to compare yet"), say(`已经记下了，下次再量就能看出什么变大了。${kept()}`, `It’s recorded. Measure again later to see what grew. ${kept()}`)];
  };
  return <Nothing symbol={say3()[0]} title={say3()[1]} note={say3()[2]}><If when={state() === "stopped"}><Act title={say("再量一次", "Measure again")} onPress={unpacker.start} /></If></Nothing>;
}
