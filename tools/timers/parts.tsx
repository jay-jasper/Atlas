// 小窗和大窗口都用的：写一句就开始、正在走的一行、秒表。
import { accent, Act, fade, inkOn, page, perform, say, Symbol } from "atlas-sdk";
import { type InputRef, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { begin, late, left, long, more, nameOf, now, passed, precise, press, recent, remove, resetWatch, spoken, text, type Timer, toggle, watch } from "./store";
import { readTimes } from "./time";

export const RED = "#E5484D";

/** `naming` 是刚拖好、等着起名字的是多久。 */
export function Say(props: { naming?: number | null; named?: () => void; many: number; handle?: (node: InputRef) => void }) {
  const typed = signal("");
  const naming = () => props.naming ?? null;
  const said = () => (naming() === null && typed().trim() ? readTimes(typed(), now()) : []);
  const go = (name: string, ms: number) => perform(() => { typed.set(""); props.named?.(); return begin(name, ms); });
  const start = () => {
    const [first] = said();
    if (naming() !== null) void go(typed().trim(), naming()!);
    else if (first) void go(first.name, first.ms);
  };
  return (
    <View style={{ gap: 8 }}>
      <Input
        ref={(node) => props.handle?.(node)}
        testID="say" autoFocus={naming() !== null} autoCorrect={false} value={typed()} onChange={({ value }) => typed.set(value)} onSubmit={start}
        accessibilityLabel={naming() === null ? say("新建计时器", "New timer") : say("名称", "Name")}
        placeholder={naming() === null ? say("例如“25 泡面”或“到 18:30”", "Such as “25 tea” or “until 18:30”") : say(`${long(naming()!)}，输入名称，按回车开始`, `${long(naming()!)}. Name it, then press Return`)}
        style={{ height: 34, paddingHorizontal: 12, borderRadius: 10, fontSize: 14, color: page().text, placeholderColor: page().sub, backgroundColor: page().selected, outlineWidth: 0 }}
      />
      <If when={said().length} else={
        <If when={!typed() && recent().length}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            <Each of={recent().slice(0, props.many)} key={(one) => `${one.name} ${one.length}`}>
              {(one) => (
                <View role="button" accessibilityLabel={say(`再次开始 ${nameOf(one())}`, `Start ${nameOf(one())} again`)} onPress={() => void go(one().name, one().length)} hoverStyle={{ backgroundColor: page().selected }} style={{ maxWidth: 130, height: 26, paddingHorizontal: 10, borderRadius: 13, justifyContent: "center", backgroundColor: fade(page().text, 0.06) }}>
                  <Text style={{ fontSize: 12, numberOfLines: 1, color: page().text }}>{nameOf(one())}</Text>
                </View>
              )}
            </Each>
          </View>
        </If>
      }>
        <View style={{ gap: 2 }}>
          <Each of={said()} key="index">
            {(one) => (
              <View role="button" accessibilityLabel={say(`开始，${spoken(one())}`, `Start, ${spoken(one())}`)} onPress={() => void go(one().name, one().ms)} hoverStyle={{ backgroundColor: page().selected }} style={{ height: 30, paddingHorizontal: 12, borderRadius: 8, gap: 8, flexDirection: "row", alignItems: "center" }}>
                <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: page().text }}>{one().name || say("计时", "Timer")}</Text>
                <Text style={{ fontSize: 12, color: page().sub }}>{spoken(one())}</Text>
              </View>
            )}
          </Each>
        </View>
      </If>
    </View>
  );
}

export function Going(props: { timer: Timer }) {
  const t = () => props.timer;
  const { id } = props.timer;
  const [rang, paused] = [() => t().rang === true, () => t().end === null];
  const time = () => (rang() ? late(t()) : text(left(t())));
  return (
    <View role="group" accessibilityLabel={`${nameOf(t())}${say("，", ", ")}${time()}`} style={{ paddingVertical: 8, gap: 7 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ fontSize: rang() ? 17 : 24, lineHeight: 28, fontWeight: 600, fontVariant: ["tabular-nums"], color: rang() ? RED : paused() ? page().sub : page().text }}>{time()}</Text>
          <Text style={{ fontSize: 12, numberOfLines: 1, color: page().sub }}>{paused() ? say(`${nameOf(t())}，已暂停`, `${nameOf(t())}, paused`) : nameOf(t())}</Text>
        </View>
        <Act bare symbol="plus" title={say("增加 1 分钟", "Add 1 minute")} onPress={() => perform(() => more(id))} />
        <If when={!rang()}><Act bare symbol={paused() ? "play.fill" : "pause.fill"} title={paused() ? say("继续", "Resume") : say("暂停", "Pause")} onPress={() => perform(() => toggle(id))} /></If>
        <Act bare symbol={rang() ? "checkmark" : "xmark"} title={rang() ? say("关闭", "Dismiss") : say("删除", "Delete")} onPress={() => perform(() => remove(id))} />
      </View>
      <View style={{ height: 3, borderRadius: 2, overflow: "hidden", backgroundColor: fade(page().text, 0.1) }}>
        <View style={{ height: 3, borderRadius: 2, width: `${Math.round((rang() ? 1 : t().length ? Math.min(1, left(t()) / t().length) : 0) * 100)}%`, backgroundColor: rang() ? RED : paused() ? page().sub : accent() }} />
      </View>
    </View>
  );
}

export function Stopwatch(props: { children?: unknown }) {
  const [running, used] = [() => watch().since !== null, () => passed() > 0];
  return (
    <View style={{ height: 38, paddingLeft: 12, paddingRight: 6, borderRadius: 10, gap: 8, flexDirection: "row", alignItems: "center", backgroundColor: fade(page().text, 0.05) }}>
      <Symbol name="stopwatch" size={14} color={page().sub} />
      <Text style={{ flex: 1, fontSize: 13, fontVariant: ["tabular-nums"], color: page().text }}>{used() ? precise(passed()) : say("秒表", "Stopwatch")}</Text>
      {props.children as never}
      <If when={used() && !running()}><Act bare symbol="arrow.counterclockwise" title={say("复位", "Reset")} onPress={() => perform(resetWatch)} /></If>
      <View role="button" accessibilityLabel={running() ? say("停止秒表", "Stop stopwatch") : say("开始秒表", "Start stopwatch")} onPress={() => void perform(press)} hoverStyle={{ opacity: 0.85 }} style={{ height: 26, paddingHorizontal: 12, borderRadius: 8, justifyContent: "center", backgroundColor: running() ? page().selected : accent() }}>
        <Text style={{ fontSize: 12, fontWeight: 600, color: running() ? page().text : inkOn(accent()) }}>{running() ? say("停止", "Stop") : say("开始", "Start")}</Text>
      </View>
    </View>
  );
}
