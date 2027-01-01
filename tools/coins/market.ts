// 什么时候问价、问哪家。没人看、菜单栏没写价、也没有提醒时，一次都不问。
import { menuBar, notify, say } from "atlas-sdk";
import { cleanup, computed, effect, network, type Signal, signal, untracked, wakeCount } from "nsh";
import type { Coin } from "./catalog";
import { keepRates, rateDay, timesNow } from "./exchange";
import { moneyText, signOf } from "./money";
import { after, away, best, binancePairs, binancePath, binanceQuotes, type From, fresh, type Health, paprikaPath, paprikaQuotes, type Point, type Quote, type Range, Refused, WELL } from "./source";
import { type Alert, alerts, coins, due, moneyOf, prefs, ready, sayAlert } from "./store";

const S = 1000, M = 60 * S;
const TICK = 5 * S;
const FAST = 10 * S;
const SLOW = 30 * S;
const PAPRIKA_EVERY = 10 * M;

export const now = signal(Date.now());
const got: Record<From, Signal<Record<string, Quote>>> = { binance: signal<Record<string, Quote>>({}), paprika: signal<Record<string, Quote>>({}) };
const health = { binance: signal<Health>(WELL), paprika: signal<Health>(WELL) };
/** Binance 上已经没有的交易对。 */
const dropped = signal<string[]>([]);
const pairOf = (coin: Coin) => (coin.pair && !dropped().includes(coin.pair) ? coin.pair : undefined);

export const quoteOf = (coin: Coin): Quote | undefined => best(coin.pair ? got.binance()[coin.pair] : undefined, coin.paprika ? got.paprika()[coin.paprika] : undefined, now());
/** 能当现价用的。 */
export const liveOf = (coin: Coin): Quote | undefined => {
  const quote = quoteOf(coin);
  return quote && fresh(quote, now()) ? quote : undefined;
};
/** 两家都没有这个币了。 */
export const lost = (coin: Coin) => !pairOf(coin) && (!coin.paprika || (asked().includes(coin.paprika) && !quoteOf(coin)));

const watchers = signal(0);
/** 界面开着时用，关了就停。`lease` 是没人动多久就当没人看：搜索面板收起来时工具不知道。 */
export function watch(lease?: { ms: number; touched: () => unknown }): void {
  let on = false;
  const turn = (next: boolean) => {
    if (on !== next) untracked(() => watchers.update((n) => n + (next ? 1 : -1)));
    on = next;
  };
  if (!lease) turn(true);
  else effect(() => {
    lease.touched();
    turn(true);
    const timer = setTimeout(() => turn(false), lease.ms);
    cleanup(() => clearTimeout(timer));
  });
  cleanup(() => turn(false));
}
const loaded = signal(false);
const pace = computed(() => {
  if (!loaded() || !coins().length) return null;
  if (watchers() > 0 || menuBar.open()) return FAST;
  return (menuBar.on() && !prefs().bare) || alerts().some((one) => one.on) ? SLOW : null;
});

let binanceAt = 0;
let paprikaAt = 0;
/** 上一次问 CoinPaprika 时带了哪几个。它没有的也算问过，不一直问。 */
const asked = signal<string[]>([]);
let busy = false;

async function tryOne(from: From, run: () => Promise<void>): Promise<void> {
  try {
    await run();
    health[from].set(WELL);
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    health[from].set(after(health[from](), error, Date.now()));
  }
}
async function askBinance(pairs: string[]): Promise<void> {
  try {
    const all = await binanceQuotes(pairs);
    got.binance.update((old) => ({ ...old, ...all }));
  } catch (error) {
    // 里面有一个下架了，整批都会被退回：看看是哪个，下次不带它
    if (!(error instanceof Refused) || error.status !== 400) throw error;
    const known = await binancePairs();
    const missing = pairs.filter((one) => !(one in known));
    if (!missing.length) throw error;
    dropped.update((all) => [...all, ...missing]);
    binanceAt = 0;
  }
}
async function round(): Promise<void> {
  const every = pace();
  if (every === null || busy) return;
  busy = true;
  try {
    now.set(Date.now());
    const pairs = coins().flatMap((one) => pairOf(one) ?? []);
    if (pairs.length && now() >= health.binance().until && now() - binanceAt >= every - S) {
      binanceAt = now();
      await tryOne("binance", () => askBinance(pairs));
    }
    const ids = coins().flatMap((one) => (one.paprika && (!pairOf(one) || away(health.binance(), Date.now())) ? [one.paprika] : []));
    if (ids.length && Date.now() >= health.paprika().until && (Date.now() - paprikaAt >= PAPRIKA_EVERY || ids.some((id) => !asked().includes(id)))) {
      await tryOne("paprika", async () => {
        const all = await paprikaQuotes(ids);
        paprikaAt = Date.now();
        asked.set(ids);
        got.paprika.update((old) => ({ ...old, ...all }));
      });
    }
    now.set(Date.now());
    await ring();
    if (watchers() > 0 || menuBar.open()) await small();
  } finally {
    busy = false;
  }
}
/** 到价了：先关掉再说，免得没存上又响一遍。一轮里到了几个就合成一条，睡醒以后也只有一条。 */
async function ring(): Promise<void> {
  const byId = new Map(coins().map((one) => [one.id, one]));
  const hit = due(alerts(), (id) => { const coin = byId.get(id); return coin && liveOf(coin); }, timesNow);
  if (!hit.length) return;
  const ids = new Set(hit.map((one) => one.id));
  await alerts.set(alerts().map((one) => (ids.has(one.id) ? { ...one, on: false } : one)));
  const line = (one: Alert) => {
    const [coin, code] = [byId.get(one.coin)!, moneyOf(one)];
    const price = moneyText(liveOf(coin)?.price, { code, sign: signOf(code), times: timesNow(code) ?? 1 });
    return { title: `${coin.symbol} ${sayAlert(one)}`, price, both: `${coin.symbol} ${price}`, day: code === "USD" ? "" : say(`，按 ${rateDay()}的参考汇率计算`, ` at the reference rate for ${rateDay()}`) };
  };
  const first = line(hit[0]!);
  await notify(hit.length === 1
    ? { id: "price", title: say(`${first.title.replace(" 涨到", " 已涨到").replace(" 跌到", " 已跌到")}`, first.title.replace("Rises", "rose").replace("Falls", "fell")), body: say(`当前价格 ${first.price}${first.day}`, `Now ${first.price}${first.day}`), command: "board", input: { id: hit[0]!.coin } }
    : { id: "price", title: say(`${hit.length} 个到价提醒`, `${hit.length} price alerts`), body: [...new Set(hit.map((one) => line(one).both))].join(say("，", ", ")), command: "board" });
}

/** 走势：按币和看多久记着，旧了再问。 */
interface Path { points: Point[]; at: number; from: From; failed?: boolean }
const paths = signal<Record<string, Path>>({});
const LIVES: Record<Range | "small", number> = { small: 15 * M, day: 2 * M, week: 10 * M, month: 30 * M };
const asking = new Set<string>();
async function load(coin: Coin, range: Range | "small"): Promise<void> {
  const pair = pairOf(coin);
  const from: From | undefined = pair && !away(health.binance(), Date.now()) ? "binance" : coin.paprika ? "paprika" : undefined;
  // 小图不为 CoinPaprika 单独问，报价里带着的够画
  if (!from || (from === "paprika" && range === "small")) return;
  const key = `${coin.id} ${range}`;
  const old = paths()[key];
  const life = old?.failed ? 30 * S : from === "paprika" ? 30 * M : LIVES[range];
  if (asking.has(key) || Date.now() < health[from]().until || (old && (old.failed || old.from === from) && Date.now() - old.at < life)) return;
  asking.add(key);
  try {
    const points = from === "binance" ? await binancePath(pair!, range) : await paprikaPath(coin.paprika!, range as Range);
    paths.update((all) => ({ ...all, [key]: { points, at: Date.now(), from } }));
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    if (error.why === "limit" || error.why === "region") health[from].set(after(health[from](), error, Date.now()));
    paths.update((all) => ({ ...all, [key]: { points: old?.points ?? [], from: old?.from ?? from, at: Date.now(), failed: true } }));
  } finally {
    asking.delete(key);
  }
}
/** 自选里每个的小图，几个几个地问。 */
async function small(): Promise<void> {
  for (let i = 0; i < coins().length; i += 5) await Promise.all(coins().slice(i, i + 5).map((one) => load(one, "small")));
}
const SPANS: Record<Range | "small", number> = { small: 24 * 60 * M, day: 24 * 60 * M, week: 7 * 24 * 60 * M, month: 30 * 24 * 60 * M };
/** 一条走势，最后接上现价。没有是空的。 */
export function pathOf(coin: Coin, range: Range | "small"): Point[] {
  const quote = quoteOf(coin);
  const path = paths()[`${coin.id} ${range}`];
  // 小图没单独问过的，用大图的，或者报价里带着的几个点
  const own = [path?.points, ...(range === "small" ? [paths()[`${coin.id} day`]?.points, quote?.path] : [])].find((one) => one?.length) ?? [];
  if (!own.length) return [];
  const end = quote && quote.at > own.at(-1)![0] ? [...own, [quote.at, quote.price] as Point] : own;
  return end.filter(([at]) => at >= end.at(-1)![0] - SPANS[range] * 1.05);
}
export const pathFailed = (coin: Coin, range: Range) => paths()[`${coin.id} ${range}`]?.failed === true;
/** 开着大图时用，旧了自己再问。 */
export function keepPath(coin: () => Coin, range: () => Range): void {
  effect(() => {
    const [one, wide] = [coin(), range()];
    now();
    untracked(() => void load(one, wide).catch((error: unknown) => console.error(error)));
  });
}

const minutes = (ms: number) => Math.max(1, Math.round(ms / M));
export const agoText = (at: number) => {
  const n = minutes(now() - at);
  return n < 60 ? say(`${n} 分钟前`, `${n} min ago`) : n < 48 * 60 ? say(`${Math.round(n / 60)} 小时前`, `${Math.round(n / 60)} h ago`) : say(`${Math.round(n / 1440)} 天前`, `${Math.round(n / 1440)} days ago`);
};
/** 正写着的价来自哪几家。刚换来源时旧的那家还没过时，照实写。 */
export const sources = computed<From[]>(() => (["binance", "paprika"] as const).filter((from) => coins().some((one) => quoteOf(one)?.from === from)));
export const quoted = () => coins().some((one) => quoteOf(one));
export const paprikaShown = () => sources().includes("paprika");
/** 出了什么事，用户要知道的一句话；没事是 `null`。 */
export function trouble(): { text: string; stale: boolean } | null {
  const [b, p] = [health.binance(), health.paprika()];
  if (!coins().length || (!b.why && !p.why)) return null;
  if (!b.why) return coins().some((one) => !pairOf(one) && !liveOf(one)) ? { text: say("暂时无法连接 CoinPaprika，部分币种没有价格", "CoinPaprika can’t be reached, so some coins have no current price"), stale: false } : null;
  const why = b.why === "region" ? say("Binance 在你所在的地区不可用", "Binance isn’t available in your region")
    : b.why === "denied" ? say("未允许连接 Binance", "Connecting to Binance isn’t allowed")
      : b.why === "limit" ? say("Binance 限制了请求频率", "Binance is limiting requests") : say("无法连接 Binance", "Can’t reach Binance");
  if (coins().some((one) => liveOf(one)?.from === "paprika" && pairOf(one))) return { text: say(`${why}，暂用 CoinPaprika 的价格，约 10 分钟更新一次，提醒可能延迟`, `${why}. Using CoinPaprika, updated about every 10 minutes, so alerts may be late`), stale: false };
  if (coins().every((one) => liveOf(one))) return null; // 刚断一次，价还是新的
  if (b.why === "offline" && p.why !== "limit") return { text: quoted() ? say("网络已断开，显示的是断开前的价格", "You’re offline. These are the last known prices") : say("网络已断开，恢复后会自动更新", "You’re offline. Prices will load once you’re back online"), stale: true };
  // 刚决定换，还没问到
  if (away(b, now()) && !p.why && !asked().length) return { text: say(`${why}，正在切换到 CoinPaprika`, `${why}. Switching to CoinPaprika`), stale: true };
  return { text: say(`${why}，${p.why ? "CoinPaprika 也没有回应，" : ""}正在重试`, `${why}${p.why ? ", and CoinPaprika isn’t responding either" : ""}. Trying again`), stale: true };
}

const log = (error: unknown) => console.error(error);
/** 不等下一轮，现在就问。对方让等的照样等。 */
export function hurry(): void {
  binanceAt = 0;
  for (const one of [health.binance, health.paprika]) if (one().why === "offline" || one().why === "down") one.set({ ...one(), until: 0 });
  void round().catch(log);
}
export function begin(): void {
  void ready.then(() => loaded.set(true), log);
  keepRates(() => pace() !== null);
  effect(() => {
    if (pace() === null) return;
    untracked(() => void round().catch(log));
    const timer = setInterval(() => void round().catch(log), TICK);
    cleanup(() => clearInterval(timer));
  });
  // 刚加的币、睡醒、重新连上网，马上问一次
  effect(() => {
    coins().length;
    wakeCount();
    network().online;
    untracked(() => { if (loaded() && pace() !== null) hurry(); });
  });
}
