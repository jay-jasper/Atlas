import { beforeLeaving, Button, Choices, colors, fade, look, notify, openCommand, program, say, setChrome, setting, tool, widget } from "atlas-sdk";
import { cleanup, computed, effect, Scroll, signal, Text, View } from "nsh";
import { saved } from "../shared/saved";
import { Spark } from "../shared/Spark";
import { canRead, Connect, restore } from "./Connect";
import { alerts, left, level, type Limit, over, pace, parts, type Said } from "./limits";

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
  /** Claude Code 的状态行里说的，没连上是空的。 */
  claude?: Omit<Limit, "who">[];
  /** 状态行连着没有。连上以后要等它下一次回答才有数。 */
  linked?: boolean;
}
interface Trouble { who: "claude" | "codex"; level: 1 | 2 | 3 }
const usage = signal<Usage | null>(null);
const at = signal<number | null>(null);
const problem = signal("");
const now = signal(Date.now());
const said = saved<Said>("said", {});
let running = false;
async function load(): Promise<void> {
  if (running) return;
  running = true;
  await program.start<{ at?: number; done?: Usage }>("usage", [], {
    message(m) { if (m.done) { usage.set(m.done); now.set(Date.now()); problem.set(""); show(); void remind().catch((error: unknown) => console.warn(String(error))); } else at.set(m.at ?? null); },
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
const window = (minutes: number) => (minutes >= 40_000 ? say("每月", "monthly") : minutes >= 10_000 ? say("每周", "weekly") : minutes >= 1440 ? say(`每 ${Math.round(minutes / 1440)} 天`, `${Math.round(minutes / 1440)}-day`) : say(`每 ${Math.round(minutes / 60)} 小时`, `${Math.round(minutes / 60)}-hour`));
const limits = (): Limit[] => {
  const u = usage();
  return [...(u?.claude ?? []).map((l) => ({ ...l, who: "Claude" as const })), ...(u?.limits?.rows ?? []).map((l) => ({ ...l, who: "Codex" as const, at: Date.parse(u!.limits!.at) || 0 }))];
};
const long = (ms: number) => {
  const { d, h, m } = parts(ms);
  return [d && say(`${d} 天`, `${d} d`), h && say(`${h} 小时`, `${h} h`), m && say(`${m} 分`, `${m} min`)].filter(Boolean).join(" ");
};
const rest = (l: Limit) => (l.used >= 100 ? say("用完了", "Used up") : say(`还剩 ${left(l)}%`, `${left(l)}% left`));
const resets = (l: Limit) => (l.resets ? say(`${long(l.resets - now())}后重置`, `Resets in ${long(l.resets - now())}`) : "");
/** 剩 20% 说一次，重置以后重新算。 */
async function remind(): Promise<void> {
  if (setting("low") === false) return;
  await said.ready;
  const { tell, said: next } = alerts(limits(), said(), Date.now());
  if (!tell.length) return;
  await said.set(next); // 先记下，免得两次读到一起说两遍
  for (const l of tell) void notify({ id: `${l.who} ${l.minutes}`, title: l.used >= 100 ? say(`${l.who} ${window(l.minutes)}的额度用完了`, `Your ${l.who} ${window(l.minutes)} limit is used up`) : say(`${l.who} ${window(l.minutes)}的额度只剩 ${left(l)}%`, `Your ${l.who} ${window(l.minutes)} limit is down to ${left(l)}%`), body: resets(l), command: "show" });
}
function show(): void {
  const rows = (usage()?.rows ?? []).filter((r) => r.day === dayOf(0));
  widget.set({ rows: [{ id: "show", title: say("今天", "Today"), note: `${money(rows)}  ${tokens(sum(rows, total))}` }, ...limits().filter((l) => !over(l, Date.now())).map((l) => ({ id: "show", title: `${l.who} ${window(l.minutes)}`, note: [rest(l), resets(l).toLowerCase()].filter(Boolean).join(say("，", ", ")) }))], empty: "" });
}
const ORANGE = "#F08C2E", RED = "#E5484D";
/** 一段额度：剩多少、一条横条、几时重置、照这样够不够。颜色只是帮着看，要紧的旁边都有字。 */
function Bar(props: { limit: Limit }) {
  const l = () => props.limit;
  const gone = () => over(l(), now());
  const how = () => (gone() ? "fine" : level(l()));
  const color = () => ({ fine: "#30A46C", low: ORANGE, last: RED, out: RED })[how()];
  const guess = () => {
    const p = pace(l(), now());
    return p === null ? "" : p === "lasts" ? say("照现在的速度撑得到", "at this pace it will last") : say(`照现在的速度，约 ${long(p - now())}后用完`, `at this pace it runs out in about ${long(p - now())}`);
  };
  const old = () => now() - l().at > 30 * 60_000;
  const under = () => (gone() ? say("已经重置，用一次才知道还剩多少", "Has reset. Use it once to see what’s left") : [resets(l()), guess()].filter(Boolean).join(say("，", ", ")));
  const word = () => ({ fine: "", low: say("不多了", "Getting low"), last: say("快用完了", "Almost gone"), out: "" })[how()];
  return (
    <View role="group" accessibilityLabel={[`${l().who} ${window(l().minutes)}`, gone() ? "" : rest(l()), word(), under()].filter(Boolean).join(say("，", ", "))} style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
        <Text style={{ flex: 1, fontSize: 14, color: colors().text }}>{`${l().who} ${window(l().minutes)}`}</Text>
        <If when={word()}><Text style={{ fontSize: 12, fontWeight: 600, color: colors().text }}>{word()}</Text></If>
        <If when={!gone()}><Text style={{ fontSize: 14, fontWeight: 600, color: colors().text }}>{rest(l())}</Text></If>
      </View>
      <View style={{ height: 6, borderRadius: 3, overflow: "hidden", backgroundColor: fade(colors().text, 0.12) }}>
        <View style={{ height: 6, borderRadius: 3, width: `${gone() ? 0 : Math.min(100, Math.max(1, l().used))}%`, backgroundColor: color() }} />
      </View>
      <Text style={{ fontSize: 12, lineHeight: 17, color: colors().sub }}>{`${under()}${old() && !gone() ? say(`。这是 ${stamp(l().at)} 的数`, `. As of ${stamp(l().at)}`) : ""}`}</Text>
    </View>
  );
}
const stamp = (at: number) => new Date(at).toLocaleString(look().chinese ? "zh-CN" : "en-US", { ...(new Date(at).toDateString() === new Date().toDateString() ? {} : { month: "short", day: "numeric" }), hour: "2-digit", minute: "2-digit" });
const down = (one: Trouble) => {
  const name = one.who === "claude" ? "Claude Code" : "Codex";
  return [say(`${name} 现在比平时慢，不是你的问题`, `${name} is slower than usual. It’s not you`), say(`${name} 现在有一部分用不了，不是你的问题`, `Part of ${name} is down. It’s not you`), say(`${name} 现在用不了，不是你的问题`, `${name} is down. It’s not you`)][one.level - 1]!;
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
    const check = () => void program.json<Trouble[]>("usage", ["trouble", ...who], { seconds: 30 }).then((all) => trouble.set(all), (error: unknown) => console.warn(String(error)));
    check();
    const again = setInterval(check, 5 * 60_000);
    return () => clearInterval(again);
  });
  const span = signal<"1" | "7" | "30" | "90">("7");
  const rows = () => (usage()?.rows ?? []).filter((r) => r.day > dayOf(Number(span())));
  const models = () => [...new Set(rows().map((r) => r.model))].map((model) => ({ model, rows: rows().filter((r) => r.model === model) })).sort((a, b) => sum(b.rows, (r) => r.cost ?? 0) - sum(a.rows, (r) => r.cost ?? 0) || sum(b.rows, total) - sum(a.rows, total));
  effect(() => setChrome({ search: false, title: say("AI 用量", "AI usage"), status: problem() || (at() !== null ? say(`第一次要读完全部记录，${Math.round(at()! * 100)}%`, `Reading your history for the first time, ${Math.round(at()! * 100)}%`) : ""), actions: [{ title: say("刷新", "Refresh"), shortcut: "mod+r", run: load }, ...(canRead ? [{ title: say("从 Claude Code 读额度", "Read limits from Claude Code"), run: () => openCommand("claude") }] : [])] }));
  const small = { fontSize: 13, lineHeight: 19, color: colors().sub } as const;
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ padding: 20, gap: 20 }}>
        <If when={usage()} else={<Text style={small}>{problem() || say("正在读 Claude Code 和 Codex 的记录", "Reading Claude Code and Codex logs")}</Text>}>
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
              <Each of={limits()} key={(l) => `${l.who} ${l.minutes}`}>{(l) => <Bar limit={l()} />}</Each>
              <If when={canRead && !usage()!.claude?.length && asked().includes("claude")}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                  <Text style={{ ...small, flex: 1 }}>{usage()!.linked ? say("Claude 的额度连上了，等 Claude Code 下一次回答就有", "Claude’s limits are connected and will appear after Claude Code’s next answer") : say("Claude 的额度可以从 Claude Code 的状态行读，要先连一下", "Claude’s limits can be read from Claude Code’s status line once you connect it")}</Text>
                  <Button title={usage()!.linked ? say("看看", "Details") : say("看看怎么连", "See how")} onPress={() => openCommand("claude")} />
                </View>
              </If>
              <If when={!canRead && asked().includes("claude")}><Text style={small}>{say("Claude 的额度现在只有 Mac 上能读。在 Claude Code 里输入 /usage 看", "Claude’s limits can only be read on a Mac for now. Type /usage in Claude Code")}</Text></If>
            </View></If>
            <Choices label={say("多久", "Period")} value={span()} options={[{ value: "1", title: say("今天", "Today") }, { value: "7", title: say("7 天", "7 days") }, { value: "30", title: say("30 天", "30 days") }, { value: "90", title: say("90 天", "90 days") }]} onChange={(v) => span.set(v)} />
            <View style={{ gap: 2 }}>
              <Text style={{ fontSize: 34, fontWeight: 600, color: colors().text }}>{money(rows())}</Text>
              <Text style={small}>{say(`按接口的价格折算，共 ${tokens(sum(rows(), total))} 个 token。用订阅的话不会真的收这么多`, `At API prices, for ${tokens(sum(rows(), total))} tokens. On a subscription you aren’t charged this`)}</Text>
              <If when={usage()!.priced === false}><Text style={small}>{say("价格表没下载到，联网后再刷新", "The price list couldn’t be downloaded. Refresh when you’re online")}</Text></If>
            </View>
            <If when={span() !== "1" && models().length > 0}><Spark height={80} label={say("每天用了多少", "Usage per day")} values={Array.from({ length: Number(span()) }, (_, i) => sum(rows().filter((r) => r.day === dayOf(Number(span()) - 1 - i)), (r) => r.cost ?? 0))} /></If>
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
          </View>
        </If>
      </View>
    </Scroll>
  );
}
beforeLeaving(restore);
tool({ show: { view: () => <Show /> }, claude: { view: () => <Connect known={() => (usage()?.claude?.length ?? 0) > 0} changed={load} /> } }, () => {
  void load();
  setInterval(() => void load(), 5 * 60_000);
});
