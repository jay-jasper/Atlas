// 计时的大窗口：左边是专注，一个大数字和要做的事，下面是这周每天多久；右边是正在走的计时器和秒表。
import { accent, Act, Desk, DeskBar, fade, page, perform, say, Sheet } from "atlas-sdk";
import { cleanup, computed, effect, type InputRef, keymap, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { clock, left, lengths, moreFocus, phaseName, rounds, sessions, setGoal, skipFocus, stopFocus, today, toggleFocus, WEEKS } from "./focus";
import { Course } from "./Glance";
import { Going, Say, Stopwatch } from "./parts";
import { lap, long, now, precise, text, timers, watch } from "./store";
import { dayOf, goals, monday, sum, week } from "./week";

const Title = (props: { children: string }) => <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{props.children}</Text>;

export function Timing() {
  let box: InputRef | undefined;
  const here = { when: "always", scope: "window" } as const;
  keymap.bind("mod+n", () => box?.focus(), here);
  keymap.bind("mod+enter", () => void perform(() => toggleFocus()), here);
  keymap.bind("mod+e", () => void perform(moreFocus), here);
  keymap.bind("mod+right", () => void perform(skipFocus), { when: "notEditing", scope: "window" });
  return (
    <Desk>
      <DeskBar clear title={say("计时", "Timers")} />
      <View style={{ flex: 1, flexDirection: "row" }}>
        <Scroll style={{ flex: 1 }}>
          <View style={{ paddingLeft: 24, paddingRight: 20, paddingBottom: 24, gap: 24 }}>
            <Stage />
            <Week />
          </View>
        </Scroll>
        <View style={{ width: 292, borderLeftWidth: 1, borderColor: page().shore }}>
          <Scroll style={{ flex: 1 }}>
            <View style={{ paddingHorizontal: 16, paddingBottom: 20, gap: 14 }}>
              <Say many={6} handle={(node) => (box = node)} />
              <If when={timers().length} else={<Text style={{ paddingHorizontal: 12, paddingVertical: 10, fontSize: 13, lineHeight: 19, color: page().sub }}>{say("没有正在运行的计时器。输入时长和名称，按回车开始，可同时运行多个", "No timers running. Type a duration and a name, then press Return. You can run several at once")}</Text>}>
                <View style={{ paddingHorizontal: 12 }}><Each of={[...timers()].sort((a, b) => Number(b.rang ?? false) - Number(a.rang ?? false))} key={(t) => t.id}>{(t) => <Going timer={t()} />}</Each></View>
              </If>
              <Laps />
            </View>
          </Scroll>
        </View>
      </View>
    </Desk>
  );
}

function Stage() {
  /** 正在打的字；没在打就是 null，跟着正在走的那一段。 */
  const typed = signal<string | null>(null);
  const goal = () => typed() ?? clock()?.goal ?? "";
  const keep = () => perform(async () => { if (!clock()) return; await setGoal(goal()); typed.set(null); });
  const start = () => perform(async () => { await toggleFocus(goal()); typed.set(null); });
  const c = () => clock();
  const going = () => c() !== null && c()!.end !== null;
  const state = () => (!c() ? say(`${long(lengths().work)}，然后休息 ${long(lengths().short)}`, `${long(lengths().work)}, then a ${long(lengths().short)} break`) : `${phaseName(c()!.phase)}${going() ? "" : say("，已暂停", ", paused")}`);
  return (
    <View style={{ paddingTop: 10, gap: 14, alignItems: "center" }}>
      <Input
        autoCorrect={false}
        accessibilityLabel={say("这次要做什么", "What are you working on")}
        placeholder={say("这次要做什么（选填）", "What are you working on? (optional)")}
        value={goal()}
        onChange={({ value }) => typed.set(value)}
        onBlur={() => void keep()}
        onSubmit={() => void (c() ? keep() : start())}
        style={{ width: "100%", maxWidth: 420, height: 38, paddingHorizontal: 16, borderRadius: 19, textAlign: "center", fontSize: 15, color: page().text, placeholderColor: page().sub, backgroundColor: page().water }}
      />
      <View style={{ alignItems: "center" }}>
        <Text accessibilityLabel={say(`还剩 ${Math.ceil(left() / 60_000)} 分钟`, `${Math.ceil(left() / 60_000)} minutes left`)} style={{ fontSize: 92, lineHeight: 100, fontWeight: 300, fontVariant: ["tabular-nums"], color: c() && !going() ? page().sub : page().text }}>{text(left())}</Text>
        <Text style={{ fontSize: 13, lineHeight: 18, color: page().sub }}>{state()}</Text>
      </View>
      <View style={{ width: "100%", maxWidth: 320 }}><Course height={6} /></View>
      <View style={{ flexDirection: "row", justifyContent: "center", gap: 8 }}>
        <Act strong symbol={going() ? "pause.fill" : "play.fill"} title={!c() ? say("开始专注", "Start focus") : going() ? say("暂停", "Pause") : say("继续", "Resume")} onPress={() => perform(() => (c() ? toggleFocus() : start()))} />
        <If when={c()}>
          <Act title={say("延长 5 分钟", "Add 5 minutes")} onPress={() => perform(moreFocus)} />
          <Act title={say("跳过", "Skip")} onPress={() => perform(skipFocus)} />
          <Act title={say("停止", "Stop")} onPress={() => perform(stopFocus)} />
        </If>
      </View>
    </View>
  );
}

const TALL = 96;
function Week() {
  const back = signal(0);
  const picked = signal<number | null>(null);
  const start = () => monday(now(), -back());
  const days = computed(() => week(sessions(), start()));
  const most = () => Math.max(3_600_000, ...days().map((d) => d.spent));
  const total = () => sum(days());
  /** 看哪天做了什么：点过的那天，不然是今天。 */
  const at = () => picked() ?? (back() ? null : dayOf(now()));
  const done = () => (at() === null ? [] : goals(sessions(), at()!));
  const name = (day: number) => ["日", "一", "二", "三", "四", "五", "六"].map((zh, i) => say(zh, ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][i]!))[new Date(day).getDay()]!;
  const date = (day: number) => say(`${new Date(day).getMonth() + 1}月${new Date(day).getDate()}日`, `${new Date(day).getMonth() + 1}/${new Date(day).getDate()}`);
  const turn = (by: number) => { back.set(Math.min(WEEKS, Math.max(0, back() + by))); picked.set(null); };
  const short = (ms: number) => (ms < 60_000 ? "" : ms < 3_600_000 ? say(`${Math.round(ms / 60_000)} 分`, `${Math.round(ms / 60_000)}m`) : say(`${(ms / 3_600_000).toFixed(1)} 时`, `${(ms / 3_600_000).toFixed(1)}h`));
  return (
    <View style={{ gap: 8 }}>
      <View style={{ height: 28, flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Title>{back() === 0 ? say("这周", "This week") : back() === 1 ? say("上周", "Last week") : say(`${date(start())} 当周`, `Week of ${date(start())}`)}</Title>
        <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{total() ? say(`专注 ${long(Math.round(total() / 60_000) * 60_000)}`, `${long(Math.round(total() / 60_000) * 60_000)} focused`) : say("没有专注记录", "No focus time")}</Text>
        <Act bare symbol="chevron.left" title={say("上一周", "Previous week")} disabled={back() >= WEEKS} onPress={() => turn(1)} />
        <Act bare symbol="chevron.right" title={say("下一周", "Next week")} disabled={back() === 0} onPress={() => turn(-1)} />
      </View>
      <Sheet style={{ padding: 14, gap: 12 }}>
        <View style={{ flexDirection: "row" }}>
          <Each of={days()} key="index">
            {(d) => {
              const now_ = () => d().day === dayOf(now());
              return (
                <View role="button" accessibilityLabel={`${date(d().day)} ${long(Math.round(d().spent / 60_000) * 60_000)}`} accessibilityState={{ selected: picked() === d().day }} onPress={() => picked.set(picked() === d().day ? null : d().day)} hoverStyle={{ backgroundColor: fade(page().text, 0.05) }} style={{ flex: 1, paddingVertical: 4, gap: 5, borderRadius: 9, alignItems: "center", backgroundColor: picked() === d().day ? page().selected : "transparent" }}>
                  <View style={{ height: TALL + 18, justifyContent: "flex-end", alignItems: "center", gap: 4 }}>
                    <Text style={{ fontSize: 11, lineHeight: 14, fontVariant: ["tabular-nums"], color: page().sub }}>{short(d().spent)}</Text>
                    <View style={{ width: 26, height: Math.max(3, Math.round((d().spent / most()) * TALL)), borderRadius: d().spent ? 7 : 2, backgroundColor: !d().spent ? fade(page().text, 0.12) : now_() ? accent() : fade(accent(), 0.5) }} />
                  </View>
                  <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: now_() ? 700 : 400, color: now_() ? page().text : page().sub }}>{name(d().day)}</Text>
                </View>
              );
            }}
          </Each>
        </View>
        <If when={done().length}>
          <View style={{ paddingTop: 10, gap: 6, borderTopWidth: 1, borderColor: page().shore }}>
            <Each of={done().slice(0, 6)} key={(g) => g.goal}>
              {(g) => (
                <View style={{ minHeight: 20, gap: 10, flexDirection: "row", alignItems: "center" }}>
                  <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: g().goal ? page().text : page().sub }}>{g().goal || say("未填写内容", "No name")}</Text>
                  <Text style={{ fontSize: 12, fontVariant: ["tabular-nums"], color: page().sub }}>{long(Math.round(g().spent / 60_000) * 60_000)}</Text>
                </View>
              )}
            </Each>
            <If when={done().length > 6}><Text style={{ fontSize: 12, color: page().sub }}>{say(`还有 ${done().length - 6} 项`, `${done().length - 6} more`)}</Text></If>
          </View>
        </If>
      </Sheet>
    </View>
  );
}

function Laps() {
  const running = () => watch().since !== null;
  effect(() => {
    if (!running()) return;
    const fast = setInterval(() => now.set(Date.now()), 100); // 秒表走着时数得快一点
    cleanup(() => clearInterval(fast));
  });
  const laps = () => watch().laps.map((at, i, all) => ({ n: i + 1, took: at - (all[i - 1] ?? 0) })).reverse();
  return (
    <View style={{ gap: 6 }}>
      <Stopwatch><If when={running()}><Act bare symbol="flag" title={say("计圈", "Lap")} onPress={() => perform(lap)} /></If></Stopwatch>
      <Each of={laps()} key={(l) => l.n}>
        {(l) => <View style={{ height: 24, paddingHorizontal: 12, flexDirection: "row", alignItems: "center" }}><Text style={{ flex: 1, fontSize: 12, color: page().sub }}>{say(`第 ${l().n} 圈`, `Lap ${l().n}`)}</Text><Text style={{ fontSize: 12, fontVariant: ["tabular-nums"], color: page().text }}>{precise(l().took)}</Text></View>}
      </Each>
    </View>
  );
}
