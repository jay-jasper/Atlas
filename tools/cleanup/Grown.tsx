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
  keymap.bind("mod+r", () => { if (!going()) unpacker.start(); }, { when: "always", scope: "window" });
  const oldest = () => memory().all.filter((one) => one.at < (now()?.began ?? 0)).at(-1);
  const head = () => {
    const [first] = all()?.grown ?? [];
    // 名字可能很长，数字放前面才不会被截掉
    if (first) return say(`“${first.item.name}”增加了 ${sizeText(first.by)}`, `“${first.item.name}” grew by ${sizeText(first.by)}`);
    if (going()) return say("正在计算…", "Measuring…");
    return all() ? say("没有明显增长", "Nothing grew much") : say("增长情况", "What grew");
  };
  const note = () => {
    const [grown, step] = [all()?.grown ?? [], going() ? say(`正在计算，已检查 ${now()!.steps} 处，共 ${now()!.count} 处`, `Measuring, ${now()!.steps} of ${now()!.count} places checked`) : now()?.state === "stopped" ? say("未全部计算，仅比较已计算的项目", "Stopped early, so only what was measured is compared") : ""];
    const total = grown.length > 1 ? say(`共增长 ${sizeText(grown.reduce((sum, one) => sum + one.by, 0))}`, `${sizeText(grown.reduce((sum, one) => sum + one.by, 0))} of growth in all`) : "";
    return [past() ? say(`与${momentOf(past()!.at)}的记录比较`, `Compared with ${momentOf(past()!.at)}`) : "", step || total].filter(Boolean).join(say("，", ". "));
  };
  const rest = () => {
    const { unsure, same } = all()!;
    return [
      same ? say(`另外 ${same} 项变化不到 ${sizeText(NOTABLE)}。`, `${same} more changed by less than ${sizeText(NOTABLE)}.`) : "",
      unsure ? say(`${unsure} 项无法比较，因为当时未计算或可访问的范围不同，未计入。`, `${unsure} couldn’t be compared and aren’t included, because they weren’t measured then or a different part was visible.`) : "",
    ].filter(Boolean).join(say("", " "));
  };
  return (
    <View style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: 26, paddingTop: 4, paddingBottom: 16, gap: 12, flexDirection: "row", alignItems: "center" }}>
        <View style={{ flex: 1, gap: 3 }}>
          <Text role="header" style={{ fontSize: 22, lineHeight: 28, fontWeight: 700, numberOfLines: 1, color: page().text }}>{head()}</Text>
          <Text accessibilityLiveRegion="polite" style={{ ...small(), numberOfLines: 1, fontVariant: ["tabular-nums"] }}>{note()}</Text>
        </View>
        <Segments label={say("比较对象", "Compare with")} value={since()} options={[{ value: "last" as Since, title: say("上次", "Last time") }, { value: "week" as Since, title: say("一周前", "A week ago") }, { value: "month" as Since, title: say("一个月前", "A month ago") }]} onChange={since.set} />
        <If when={going()} else={<Act bare symbol="arrow.clockwise" title={say("重新计算", "Measure again")} onPress={unpacker.start} />}><Act bare symbol="stop.fill" title={say("停止", "Stop")} onPress={stopScan} /></If>
      </View>
      <View style={{ flex: 1, borderTopWidth: 1, borderColor: page().shore }}>
        <If when={all()} else={<Empty since={since()} oldest={oldest()?.at} />}>
          <Scroll style={{ flex: 1 }}>
            <View style={{ paddingHorizontal: 14, paddingTop: 8, paddingBottom: 26 }}>
              <Each of={all()!.grown} key={(one) => one.item.id}>{(one) => <Line change={one()} most={most()} open={props.open} />}</Each>
              <If when={all()!.shrunk.length}>
                <Text role="header" style={{ marginTop: 14, paddingVertical: 10, paddingHorizontal: 12, fontSize: 14, fontWeight: 700, color: page().text }}>{say("已减小", "Got smaller")}</Text>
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
        <Text style={{ ...small(), numberOfLines: 1, fontVariant: ["tabular-nums"] }}>{one().before ? say(`从 ${sizeText(one().before)} 到 ${sizeText(one().now)}`, `From ${sizeText(one().before)} to ${sizeText(one().now)}`) : say("当时没有此项", "Wasn’t there then")}</Text>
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
  const kept = () => say("只记录各项的大小和时间，不记录文件名，且仅保存在这台 Mac 上。", "Only sizes and times are kept, never file names, and only on this Mac.");
  const say3 = (): [string, string, string] => {
    if (memoryTrouble()) return ["exclamationmark.triangle", say("无法读取以前的记录", "Couldn’t read earlier records"), memoryTrouble()];
    if (props.oldest !== undefined) return ["calendar", props.since === "week" ? say("还没有一周前的记录", "No record from a week ago") : props.since === "month" ? say("还没有一个月前的记录", "No record from a month ago") : say("本次计算的范围与以前不同", "Different places were measured this time"), props.since === "last" ? say("工具更新后需要重新记录，下次即可比较", "The tool was updated, so it’s starting a new record. You can compare next time") : say(`最早的记录是${momentOf(props.oldest)}`.trimEnd(), `The earliest record is from ${momentOf(props.oldest)}`)];
    if (state() === "going") return ["chart.line.uptrend.xyaxis", say("首次计算，正在记录各项大小", "First measurement, recording sizes"), kept()];
    if (state() === "stopped") return ["exclamationmark.triangle", say("未全部计算，本次未记录", "Stopped early, so nothing was recorded"), scan()?.problem || say("完整计算一次后，下次即可比较", "Finish measuring once, and you can compare next time")];
    return ["chart.line.uptrend.xyaxis", say("首次计算，暂无可比较的记录", "First measurement, nothing to compare yet"), say(`已记录本次结果，下次计算后可查看增长情况。${kept()}`, `It’s recorded. Measure again later to see what grew. ${kept()}`)];
  };
  return <Nothing symbol={say3()[0]} title={say3()[1]} note={say3()[2]}><If when={state() === "stopped"}><Act title={say("重新计算", "Measure again")} onPress={unpacker.start} /></If></Nothing>;
}
