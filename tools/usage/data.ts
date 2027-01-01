// 用了多少、额度还剩多少，读一遍存下来。面板、小窗、卡片、菜单栏图标都看这一份。
import { look, notify, say, setting, widget } from "atlas-sdk";
import { signal } from "nsh";
import { saved } from "../shared/saved";
import { claudeLimits } from "./Connect";
import { alerts, left, type Limit, over, parts, type Said } from "./limits";
import { dayOf as dateOf } from "./logs";
import { count, type Counted, type Row } from "./store";

interface Usage extends Counted {
  /** Claude Code 的状态行里说的，没连上是空的。 */
  claude: Omit<Limit, "who">[];
}
export const usage = signal<Usage | null>(null);
export const at = signal<number | null>(null);
export const problem = signal("");
export const now = signal(Date.now());
const said = saved<Said>("said", {});
let running = false;
export async function load(again = false): Promise<void> {
  if (running) return;
  running = true;
  try {
    const [counted, claude] = await Promise.all([count((done) => at.set(done), again), claudeLimits().catch((error: unknown) => (console.warn(String(error)), []))]);
    usage.set({ ...counted, claude });
    now.set(Date.now());
    problem.set(counted.denied ? say("未获准读取使用记录。请选择“刷新”重新授权", "Reading the usage logs isn’t allowed. Choose Refresh to be asked again") : "");
    show();
    await remind().catch((error: unknown) => console.warn(String(error)));
  } catch (error) {
    problem.set((error as Error).message || say("未能读取全部记录", "Couldn’t finish reading the logs"));
  } finally {
    running = false;
    at.set(null);
  }
}
export const dayOf = (back: number) => { const d = new Date(); d.setDate(d.getDate() - back); return dateOf(d); };
export const tokens = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(n));
export const total = (r: Row) => r.fresh + r.write + r.read + r.out;
export const sum = (rows: Row[], of: (r: Row) => number) => rows.reduce((n, r) => n + of(r), 0);
/** 有一个模型不知道价格，就说"至少"。 */
export function money(rows: Row[]): string {
  if (!rows.length) return "$0";
  if (rows.every((r) => r.cost === undefined)) return say("价格未知", "Price unknown");
  const n = sum(rows, (r) => r.cost ?? 0);
  return `${rows.some((r) => r.cost === undefined) ? say("至少 ", "at least ") : ""}$${n < 10 ? n.toFixed(2) : Math.round(n).toLocaleString()}`;
}
export const window = (minutes: number) => (minutes >= 40_000 ? say("每月", "monthly") : minutes >= 10_000 ? say("每周", "weekly") : minutes >= 1440 ? say(`每 ${Math.round(minutes / 1440)} 天`, `${Math.round(minutes / 1440)}-day`) : say(`每 ${Math.round(minutes / 60)} 小时`, `${Math.round(minutes / 60)}-hour`));
export const limits = (): Limit[] => {
  const u = usage();
  return [...(u?.claude ?? []).map((l) => ({ ...l, who: "Claude" as const })), ...(u?.limits?.rows ?? []).map((l) => ({ ...l, who: "Codex" as const, at: Date.parse(u!.limits!.at) || 0 }))];
};
export const long = (ms: number) => {
  const { d, h, m } = parts(ms);
  return [d && say(`${d} 天`, `${d} d`), h && say(`${h} 小时`, `${h} h`), m && say(`${m} 分钟`, `${m} min`)].filter(Boolean).join(" ");
};
export const rest = (l: Limit) => (l.used >= 100 ? say("已用完", "Used up") : say(`剩余 ${left(l)}%`, `${left(l)}% left`));
export const resets = (l: Limit) => (l.resets ? say(`${long(l.resets - now())}后重置`, `Resets in ${long(l.resets - now())}`) : "");
/** 剩 20% 说一次，重置以后重新算。 */
async function remind(): Promise<void> {
  if (setting("low") === false) return;
  await said.ready;
  const { tell, said: next } = alerts(limits(), said(), Date.now());
  if (!tell.length) return;
  await said.set(next); // 先记下，免得两次读到一起说两遍
  for (const l of tell) void notify({ id: `${l.who} ${l.minutes}`, title: l.used >= 100 ? say(`${l.who} ${window(l.minutes)}额度已用完`, `Your ${l.who} ${window(l.minutes)} limit is used up`) : say(`${l.who} ${window(l.minutes)}额度仅剩 ${left(l)}%`, `Your ${l.who} ${window(l.minutes)} limit is down to ${left(l)}%`), body: resets(l), command: "show" });
}
function show(): void {
  const rows = (usage()?.rows ?? []).filter((r) => r.day === dayOf(0));
  widget.set({ rows: [{ id: "show", title: say("今天", "Today"), note: `${money(rows)}  ${tokens(sum(rows, total))}` }, ...limits().filter((l) => !over(l, Date.now())).map((l) => ({ id: "show", title: `${l.who} ${window(l.minutes)}`, note: [rest(l), resets(l).toLowerCase()].filter(Boolean).join(say("，", ", ")) }))], empty: "" });
}
/** 几点的数。 */
export const stamp = (at: number) => new Date(at).toLocaleString(look().chinese ? "zh-CN" : "en-US", { ...(new Date(at).toDateString() === new Date().toDateString() ? {} : { month: "short", day: "numeric" }), hour: "2-digit", minute: "2-digit" });
