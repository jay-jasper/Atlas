import { beforeLeaving, Button, Choices, colors, fade, menuBar, openCommand, say, schedule, setChrome, tool } from "atlas-sdk";
import { cleanup, computed, effect, Scroll, signal, Text, View } from "nsh";
import { Spark } from "../shared/Spark";
import { keepBar } from "./bar";
import { canRead, Connect, linked, restore } from "./Connect";
import { at, dayOf, limits, load, money, problem, sum, tokens, total, usage } from "./data";
import { Glance } from "./Glance";
import { LimitBar, ORANGE, RED } from "./LimitBar";
import { type Trouble, troubles } from "./status";

const down = (one: Trouble) => {
  const name = one.who === "claude" ? "Claude Code" : "Codex";
  return [say(`${name} 服务响应较慢，并非你的设备问题`, `${name} is slower than usual. The problem isn’t on your side`), say(`${name} 服务部分不可用，并非你的设备问题`, `Part of ${name} is down. The problem isn’t on your side`), say(`${name} 服务不可用，并非你的设备问题`, `${name} is down. The problem isn’t on your side`)][one.level - 1]!;
};
function Show() {
  void load();
  const timer = setInterval(() => void load(), 60_000);
  cleanup(() => clearInterval(timer));
  const trouble = signal<Trouble[]>([]);
  // 窗口开着才问官方状态页，只问用着的那几家
  const using = () => [(usage()?.claude?.length || usage()?.rows.some((r) => r.model.startsWith("claude"))) && "claude", (usage()?.limits || usage()?.rows.some((r) => !r.model.startsWith("claude"))) && "codex"].filter(Boolean).join(" ");
  const asked = computed(using);
  effect(() => {
    const who = asked().split(" ").filter(Boolean);
    if (!who.length) return;
    const check = () => void troubles(who as Trouble["who"][]).then((all) => trouble.set(all));
    check();
    const again = setInterval(check, 5 * 60_000);
    return () => clearInterval(again);
  });
  const span = signal<"1" | "7" | "30" | "90">("7");
  const rows = () => (usage()?.rows ?? []).filter((r) => r.day > dayOf(Number(span())));
  const models = () => [...new Set(rows().map((r) => r.model))].map((model) => ({ model, rows: rows().filter((r) => r.model === model) })).sort((a, b) => sum(b.rows, (r) => r.cost ?? 0) - sum(a.rows, (r) => r.cost ?? 0) || sum(b.rows, total) - sum(a.rows, total));
  effect(() => setChrome({ search: false, title: say("AI 用量", "AI usage"), status: problem() || (at() !== null ? say(`首次使用需要读取全部记录，${Math.round(at()! * 100)}%`, `Reading your history for the first time, ${Math.round(at()! * 100)}%`) : ""), actions: [{ title: say("刷新", "Refresh"), shortcut: "mod+r", run: () => load(true) }, ...(canRead ? [{ title: say("从 Claude Code 读取额度…", "Read limits from Claude Code…"), run: () => openCommand("claude") }] : [])] }));
  const small = { fontSize: 13, lineHeight: 19, color: colors().sub } as const;
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ padding: 20, gap: 20 }}>
        <If when={usage()} else={<Text style={small}>{problem() || say("正在读取 Claude Code 和 Codex 的使用记录", "Reading the Claude Code and Codex usage logs")}</Text>}>
          <View style={{ gap: 20 }}>
            <Each of={trouble()} key={(one) => one.who}>
              {(one) => (
                <View role="alert" style={{ flexDirection: "row", gap: 10, padding: 12, borderRadius: 10, backgroundColor: fade(one().level === 1 ? ORANGE : RED, 0.16) }}>
                  <View style={{ width: 9, height: 9, marginTop: 5, borderRadius: 5, backgroundColor: one().level === 1 ? ORANGE : RED }} />
                  <Text style={{ flex: 1, fontSize: 13, lineHeight: 19, color: colors().text }}>{`${down(one())}${say("。官方状态页：", ". Official status page: ")}${one().who === "claude" ? "status.claude.com" : "status.openai.com"}`}</Text>
                </View>
              )}
            </Each>
            <If when={limits().length > 0 || asked().includes("claude")}><View style={{ gap: 14 }}>
              <Each of={limits()} key={(l) => `${l.who} ${l.minutes}`}>{(l) => <LimitBar limit={l()} ink={colors()} />}</Each>
              <If when={canRead && !usage()!.claude?.length && asked().includes("claude")}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                  <Text style={{ ...small, flex: 1 }}>{linked() ? say("已连接。Claude Code 下次回答后会显示 Claude 额度", "Connected. Claude’s limits will appear after Claude Code’s next answer") : say("连接后，可以从 Claude Code 的状态行读取 Claude 额度", "Once connected, Claude’s limits are read from Claude Code’s status line")}</Text>
                  <Button title={linked() ? say("查看…", "Details…") : say("连接…", "Connect…")} onPress={() => openCommand("claude")} />
                </View>
              </If>
              <If when={!canRead && asked().includes("claude")}><Text style={small}>{say("目前仅支持在 Mac 上读取 Claude 额度。你可以在 Claude Code 中输入 /usage 查看", "Claude’s limits can only be read on a Mac for now. To see them, type /usage in Claude Code")}</Text></If>
            </View></If>
            <Choices label={say("时间范围", "Period")} value={span()} options={[{ value: "1", title: say("今天", "Today") }, { value: "7", title: say("7 天", "7 days") }, { value: "30", title: say("30 天", "30 days") }, { value: "90", title: say("90 天", "90 days") }]} onChange={(v) => span.set(v)} />
            <View style={{ gap: 2 }}>
              <Text style={{ fontSize: 34, fontWeight: 600, color: colors().text }}>{money(rows())}</Text>
              <Text style={small}>{say(`按 API 价格折算，共 ${tokens(sum(rows(), total))} 个 token。使用订阅时不会按此金额收费`, `At API prices, for ${tokens(sum(rows(), total))} tokens. With a subscription, you aren’t charged this amount`)}</Text>
              <If when={usage()!.priced === false}><Text style={small}>{say("未能下载价格表。请在联网后刷新", "Couldn’t download the price list. Refresh when you’re online")}</Text></If>
            </View>
            <If when={span() !== "1" && models().length > 0}><Spark height={80} label={say("每日费用", "Cost per day")} values={Array.from({ length: Number(span()) }, (_, i) => sum(rows().filter((r) => r.day === dayOf(Number(span()) - 1 - i)), (r) => r.cost ?? 0))} /></If>
            <View style={{ gap: 12 }}>
              <Each of={models()} key={(m) => m.model}>
                {(m) => (
                  <View style={{ flexDirection: "row", gap: 12 }}>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={{ fontSize: 14, color: colors().text }}>{m().model}</Text>
                      <Text style={{ fontSize: 12, color: colors().sub }}>{say(`输入 ${tokens(sum(m().rows, (r) => r.fresh))}，缓存写入 ${tokens(sum(m().rows, (r) => r.write))}，缓存读取 ${tokens(sum(m().rows, (r) => r.read))}，输出 ${tokens(sum(m().rows, (r) => r.out))}`, `${tokens(sum(m().rows, (r) => r.fresh))} in, ${tokens(sum(m().rows, (r) => r.write))} cache write, ${tokens(sum(m().rows, (r) => r.read))} cache read, ${tokens(sum(m().rows, (r) => r.out))} out`)}</Text>
                    </View>
                    <Text style={{ fontSize: 14, color: colors().text }}>{money(m().rows)}</Text>
                  </View>
                )}
              </Each>
              <If when={!models().length}><Text style={small}>{say("此时间范围内没有用量", "No usage in this period")}</Text></If>
            </View>
          </View>
        </If>
      </View>
    </Scroll>
  );
}
beforeLeaving(restore);
menuBar.panel(() => <Glance />, { width: 320 });
tool({ show: { view: () => <Show /> }, claude: { view: () => <Connect known={() => (usage()?.claude?.length ?? 0) > 0} changed={() => load()} /> } }, () => {
  keepBar();
  schedule.on("load", load);
  schedule.every("load", { minutes: 5 });
});
