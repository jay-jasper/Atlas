import { Choices, colors, program, say, setChrome, tool, widget } from "atlas-sdk";
import { cleanup, effect, Scroll, signal, Text, View } from "nsh";
import { Spark } from "../shared/Spark";

interface Row {
  day: string;
  model: string;
  /** 没走缓存的输入、写缓存、读缓存、输出。 */
  fresh: number;
  write: number;
  read: number;
  out: number;
  /** 美元。没有就是不知道这个模型的价格。 */
  cost?: number;
}
interface Usage {
  rows: Row[];
  /** 价格表有没有拿到。 */
  priced: boolean;
  /** Codex 自己记的订阅额度。 */
  limits?: { at: string; plan: string; rows: { used: number; minutes: number; resets: number }[] };
}
const usage = signal<Usage | null>(null);
const at = signal<number | null>(null);
const problem = signal("");
let running = false;
async function load(): Promise<void> {
  if (running) return;
  running = true;
  await program.start<{ at?: number; done?: Usage }>("usage", [], {
    message(m) { if (m.done) { usage.set(m.done); problem.set(""); show(); } else at.set(m.at ?? null); },
    end({ code, err }) { running = false; at.set(null); if (code) problem.set(err.trim() || say("没读完", "Couldn’t finish reading")); },
  }).catch((error: Error) => { running = false; problem.set(error.message); });
}
const dayOf = (back: number) => { const d = new Date(); d.setDate(d.getDate() - back); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const tokens = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(n));
const total = (r: Row) => r.fresh + r.write + r.read + r.out;
const sum = (rows: Row[], of: (r: Row) => number) => rows.reduce((n, r) => n + of(r), 0);
/** 有一个模型不知道价格，就说"至少"。 */
function money(rows: Row[]): string {
  if (!rows.length) return "$0";
  if (rows.every((r) => r.cost === undefined)) return say("价格未知", "Price unknown");
  const n = sum(rows, (r) => r.cost ?? 0);
  return `${rows.some((r) => r.cost === undefined) ? say("至少 ", "at least ") : ""}$${n < 10 ? n.toFixed(2) : Math.round(n).toLocaleString()}`;
}
const window = (minutes: number) => (minutes >= 40_000 ? say("每月", "Monthly") : minutes >= 10_000 ? say("每周", "Weekly") : minutes >= 1440 ? say(`每 ${Math.round(minutes / 1440)} 天`, `Every ${Math.round(minutes / 1440)} days`) : say(`每 ${Math.round(minutes / 60)} 小时`, `Every ${Math.round(minutes / 60)} hours`));
function show(): void {
  const rows = (usage()?.rows ?? []).filter((r) => r.day === dayOf(0));
  const limits = usage()?.limits?.rows.filter((l) => l.resets > Date.now()) ?? [];
  widget.set({ rows: [{ id: "show", title: say("今天", "Today"), note: `${money(rows)}  ${tokens(sum(rows, total))}` }, ...limits.map((l) => ({ id: "show", title: `Codex ${window(l.minutes)}`, note: say(`还剩 ${Math.max(0, Math.round(100 - l.used))}%`, `${Math.max(0, Math.round(100 - l.used))}% left`) }))], empty: "" });
}
function Show() {
  void load();
  const timer = setInterval(() => void load(), 60_000);
  cleanup(() => clearInterval(timer));
  const span = signal<"1" | "7" | "30" | "90">("7");
  const rows = () => (usage()?.rows ?? []).filter((r) => r.day > dayOf(Number(span())));
  const models = () => [...new Set(rows().map((r) => r.model))].map((model) => ({ model, rows: rows().filter((r) => r.model === model) })).sort((a, b) => sum(b.rows, (r) => r.cost ?? 0) - sum(a.rows, (r) => r.cost ?? 0) || sum(b.rows, total) - sum(a.rows, total));
  effect(() => setChrome({ search: false, title: say("AI 用量", "AI usage"), status: problem() || (at() !== null ? say(`第一次要读完全部记录，${Math.round(at()! * 100)}%`, `Reading your history for the first time, ${Math.round(at()! * 100)}%`) : ""), actions: [{ title: say("刷新", "Refresh"), shortcut: "mod+r", run: load }] }));
  const small = { fontSize: 13, lineHeight: 19, color: colors().sub } as const;
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ padding: 20, gap: 20 }}>
        <Choices label={say("多久", "Period")} value={span()} options={[{ value: "1", title: say("今天", "Today") }, { value: "7", title: say("7 天", "7 days") }, { value: "30", title: say("30 天", "30 days") }, { value: "90", title: say("90 天", "90 days") }]} onChange={(v) => span.set(v)} />
        <If when={usage()} else={<Text style={small}>{problem() || say("正在读 Claude Code 和 Codex 的记录", "Reading Claude Code and Codex logs")}</Text>}>
          <View style={{ gap: 20 }}>
            <View style={{ gap: 2 }}>
              <Text style={{ fontSize: 34, fontWeight: 600, color: colors().text }}>{money(rows())}</Text>
              <Text style={small}>{say(`按接口的价格折算，共 ${tokens(sum(rows(), total))} 个 token。用订阅的话不会真的收这么多`, `At API prices, for ${tokens(sum(rows(), total))} tokens. On a subscription you aren’t charged this`)}</Text>
              <If when={usage()!.priced === false}><Text style={small}>{say("价格表没下载到，联网后再刷新", "The price list couldn’t be downloaded. Refresh when you’re online")}</Text></If>
            </View>
            <If when={span() !== "1"}><Spark height={80} label={say("每天用了多少", "Usage per day")} values={Array.from({ length: Number(span()) }, (_, i) => sum(rows().filter((r) => r.day === dayOf(Number(span()) - 1 - i)), (r) => r.cost ?? 0))} /></If>
            <View style={{ gap: 12 }}>
              <Each of={models()} key={(m) => m.model}>
                {(m) => (
                  <View style={{ flexDirection: "row", gap: 12 }}>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={{ fontSize: 14, color: colors().text }}>{m().model}</Text>
                      <Text style={{ fontSize: 12, color: colors().sub }}>{say(`输入 ${tokens(sum(m().rows, (r) => r.fresh))}，写缓存 ${tokens(sum(m().rows, (r) => r.write))}，读缓存 ${tokens(sum(m().rows, (r) => r.read))}，输出 ${tokens(sum(m().rows, (r) => r.out))}`, `${tokens(sum(m().rows, (r) => r.fresh))} in, ${tokens(sum(m().rows, (r) => r.write))} cache write, ${tokens(sum(m().rows, (r) => r.read))} cache read, ${tokens(sum(m().rows, (r) => r.out))} out`)}</Text>
                    </View>
                    <Text style={{ fontSize: 14, color: colors().text }}>{money(m().rows)}</Text>
                  </View>
                )}
              </Each>
              <If when={!models().length}><Text style={small}>{say("这段时间没有用过", "No usage in this period")}</Text></If>
            </View>
            <View style={{ gap: 6 }}>
              <Text style={{ fontSize: 15, fontWeight: 600, color: colors().text }}>{say("订阅额度", "Subscription limits")}</Text>
              <Each of={usage()!.limits?.rows ?? []}>
                {(l) => <Text style={{ fontSize: 13, lineHeight: 19, color: colors().text }}>{l().resets && l().resets < Date.now() ? say(`Codex ${window(l().minutes)}：已经重置，用一次才知道还剩多少`, `Codex ${window(l().minutes)}: has reset. Use it once to see what’s left`) : say(`Codex ${window(l().minutes)}：还剩 ${Math.max(0, Math.round(100 - l().used))}%，${new Date(l().resets).toLocaleString([], { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })} 重置`, `Codex ${window(l().minutes)}: ${Math.max(0, Math.round(100 - l().used))}% left, resets ${new Date(l().resets).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}`)}</Text>}
              </Each>
              <If when={usage()!.limits}><Text style={small}>{say(`Codex 在 ${new Date(usage()!.limits!.at).toLocaleString()} 说的`, `As reported by Codex at ${new Date(usage()!.limits!.at).toLocaleString()}`)}</Text></If>
              <Text style={small}>{say("Claude 的额度读不到，它不写在记录里。在 Claude Code 里输入 /usage 看", "Claude’s limits can’t be read because its logs don’t include them. Type /usage in Claude Code")}</Text>
            </View>
          </View>
        </If>
      </View>
    </Scroll>
  );
}
tool({ show: { view: () => <Show /> } }, () => {
  void load();
  setInterval(() => void load(), 10 * 60_000);
});
