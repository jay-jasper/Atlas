// 两家行情：主用 Binance 的纯行情域名，用不了时换 CoinPaprika。这里只管问和读，什么时候问在 market.ts。
// 只问公开行情，不带任何用户信息。
const BINANCE = "https://data-api.binance.vision/api/v3";
const PAPRIKA = "https://api.coinpaprika.com/v1";
/** CoinPaprika 要求显示数据的地方署名，并链接到这里。 */
export const PAPRIKA_HOME = "https://coinpaprika.com";
const S = 1000, M = 60 * S, H = 60 * M;

export type From = "binance" | "paprika";
/** 什么时候、多少钱。 */
export type Point = [at: number, price: number];
export interface Quote {
  price: number;
  /** 24 小时涨跌，百分之几。 */
  change: number;
  high?: number;
  low?: number;
  /** 24 小时成交额。Binance 只算它自己这一对，CoinPaprika 是各家加起来。 */
  volume: number;
  /** 这个价是什么时候的，用这台电脑的钟。 */
  at: number;
  from: From;
  /** CoinPaprika 的报价里带着几个时刻的涨跌，够画一条小图，不用再问一次。 */
  path?: Point[];
}
export type Range = "day" | "week" | "month";
export type Why = "region" | "limit" | "offline" | "down" | "denied";
/** 没要到。`wait` 是对方说要等多久。 */
export class Refused extends Error {
  constructor(readonly why: Why, readonly wait = 0, readonly status = 0) {
    super(`${why} ${status}`);
  }
}

/** 超过这么久就是旧价。CoinPaprika 免费档约 10 分钟才更新一次。 */
const LIFE: Record<From, number> = { binance: 2 * M, paprika: 25 * M };
export const fresh = (q: Quote, now: number) => now - q.at < LIFE[q.from];
/** 两家都有时用哪个：没过时的优先，都没过时用 Binance，都过时了用新一点的。 */
export function best(binance: Quote | undefined, paprika: Quote | undefined, now: number): Quote | undefined {
  if (!binance || !paprika) return binance ?? paprika;
  if (fresh(binance, now)) return binance;
  return fresh(paprika, now) || paprika.at > binance.at ? paprika : binance;
}

/** 一家现在用不用得了。 */
export interface Health { why: Why | null; until: number; fails: number }
export const WELL: Health = { why: null, until: 0, fails: 0 };
export function after(h: Health, refused: Refused, now: number): Health {
  const fails = h.fails + 1;
  // 地区不让用的不绕，隔很久再看一次是不是换了地方
  const wait = refused.why === "region" ? 6 * H
    // 对方说等多久就等多久，不等会被封
    : refused.why === "limit" ? Math.max(refused.wait, M)
      : Math.max(refused.wait, Math.min(10 * S * 2 ** (fails - 1), 5 * M));
  return { why: refused.why, until: now + wait, fails };
}
/** 要不要换另一家。偶尔断一次不换。 */
export const away = (h: Health, now: number) => h.why === "region" || h.why === "denied" || h.fails >= 2 || (h.why === "limit" && h.until - now > 2 * M);

export function whyOf(status: number): Why {
  if (status === 451) return "region";
  return status === 429 || status === 418 || status === 402 ? "limit" : "down";
}
async function ask<T>(url: string): Promise<{ body: T; server: number }> {
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(20 * S) });
  } catch (error) {
    throw new Refused((error as { code?: string }).code === "ERR_ACCESS_DENIED" ? "denied" : "offline");
  }
  if (!response.ok) {
    // CoinPaprika 用完一个月的次数时，写的是还有几秒重新算
    const seconds = Number(response.headers.get("retry-after") ?? (response.status === 402 || response.status === 429 ? response.headers.get("ratelimit-reset") : null));
    throw new Refused(whyOf(response.status), response.status === 403 ? 10 * M : Number.isFinite(seconds) ? seconds * S : 0, response.status);
  }
  const server = Date.parse(response.headers.get("date") ?? "");
  try {
    return { body: (await response.json()) as T, server: Number.isFinite(server) ? server : Date.now() };
  } catch {
    throw new Refused("down"); // 例如酒店网络的登录页
  }
}
const good = (n: number) => Number.isFinite(n) && n > 0;

interface Ticker { symbol: string; lastPrice: string; priceChangePercent: string; highPrice: string; lowPrice: string; quoteVolume: string; closeTime: number }
export function readBinance(rows: Ticker[], server: number, now: number): Record<string, Quote> {
  return Object.fromEntries(rows.flatMap((one): [string, Quote][] => {
    const price = Number(one.lastPrice);
    if (!good(price)) return [];
    // 少人买卖的几分钟没成交很平常；一小时都没有，多半是停了，那个价就是旧的
    const quiet = server - one.closeTime;
    return [[one.symbol, { price, change: Number(one.priceChangePercent), high: Number(one.highPrice), low: Number(one.lowPrice), volume: Number(one.quoteVolume), at: quiet > H ? now - quiet : now, from: "binance" }]];
  }));
}
/** 一次问完，最多 100 个一批：20 个以内只算 2 点，一分钟有 6000 点。 */
export async function binanceQuotes(pairs: string[]): Promise<Record<string, Quote>> {
  const all: Record<string, Quote> = {};
  for (let i = 0; i < pairs.length; i += 100) {
    const { body, server } = await ask<Ticker[]>(`${BINANCE}/ticker/24hr?symbols=${encodeURIComponent(JSON.stringify(pairs.slice(i, i + 100)))}`);
    Object.assign(all, readBinance(body, server, Date.now()));
  }
  return all;
}
/** 现在能买卖的全部交易对和价格，算 4 点。 */
export async function binancePairs(): Promise<Record<string, number>> {
  const { body } = await ask<{ symbol: string; price: string }[]>(`${BINANCE}/ticker/price?symbolStatus=TRADING`);
  return Object.fromEntries(body.map((one) => [one.symbol, Number(one.price)]));
}
export const STEPS: Record<Range | "small", { interval: string; limit: number }> = {
  small: { interval: "1h", limit: 24 }, day: { interval: "15m", limit: 96 }, week: { interval: "1h", limit: 168 }, month: { interval: "4h", limit: 180 },
};
type Candle = [open: number, first: string, high: string, low: string, last: string, volume: string, close: number, ...rest: unknown[]];
export function readCandles(rows: Candle[], now: number): Point[] {
  const first = rows[0];
  return [...(first ? [[first[0], Number(first[1])] as Point] : []), ...rows.map((one): Point => [Math.min(one[6], now), Number(one[4])])].filter(([, price]) => good(price));
}
export async function binancePath(pair: string, range: Range | "small"): Promise<Point[]> {
  const { interval, limit } = STEPS[range];
  const { body, server } = await ask<Candle[]>(`${BINANCE}/klines?symbol=${encodeURIComponent(pair)}&interval=${interval}&limit=${limit}`);
  return readCandles(body, server);
}

export interface Coin24 {
  id: string;
  name: string;
  symbol: string;
  rank: number;
  last_updated: string;
  quotes: { USD: { price: number; volume_24h: number } & Record<`percent_change_${"30m" | "1h" | "6h" | "12h" | "24h"}`, number> };
}
export function readPaprika(one: Coin24, server: number, now: number): Quote | null {
  const usd = one.quotes?.USD;
  if (!usd || !good(usd.price)) return null;
  const at = now - Math.max(0, server - Date.parse(one.last_updated));
  if (!Number.isFinite(at)) return null;
  const then = ([["24h", 24], ["12h", 12], ["6h", 6], ["1h", 1], ["30m", 0.5]] as const).flatMap(([key, hours]): Point[] => {
    const price = usd.price / (1 + usd[`percent_change_${key}`] / 100);
    return good(price) ? [[at - hours * H, price]] : [];
  });
  return { price: usd.price, change: usd.percent_change_24h, volume: usd.volume_24h, at, from: "paprika", path: [...then, [at, usd.price]] };
}
/** 市值靠前的 2000 个，一次请求。名称也从这里来。 */
export async function paprikaAll(): Promise<{ rows: Coin24[]; server: number }> {
  const { body, server } = await ask<Coin24[]>(`${PAPRIKA}/tickers?quotes=USD`);
  return { rows: body, server };
}
/** 每个地址一个月只有两万次：几个就一个个问，多了取整张表，也只算一次。 */
export async function paprikaQuotes(ids: string[]): Promise<Record<string, Quote>> {
  const got = ids.length > 3 ? [await paprikaAll()] : await Promise.all(ids.map(async (id) => {
    const { body, server } = await ask<Coin24>(`${PAPRIKA}/tickers/${encodeURIComponent(id)}?quotes=USD`).catch((error: unknown) => {
      if (error instanceof Refused && error.status === 404) return { body: null, server: 0 };
      throw error;
    });
    return { rows: body ? [body] : [], server };
  }));
  const wanted = new Set(ids);
  return Object.fromEntries(got.flatMap(({ rows, server }) => rows.filter((one) => wanted.has(one.id)).flatMap((one): [string, Quote][] => {
    const quote = readPaprika(one, server, Date.now());
    return quote ? [[one.id, quote]] : [];
  })));
}
/** 免费档一天以内按小时，再久只有按天的。 */
export async function paprikaPath(id: string, range: Range): Promise<Point[]> {
  const now = Date.now();
  const from = range === "day" ? now - 24 * H + 5 * M : now - (range === "week" ? 7 : 30) * 24 * H;
  const { body } = await ask<{ timestamp: string; price: number }[]>(`${PAPRIKA}/tickers/${encodeURIComponent(id)}/historical?start=${Math.floor(from / 1000)}&interval=${range === "day" ? "1h" : "1d"}`);
  return body.map((one): Point => [Date.parse(one.timestamp), one.price]).filter(([at, price]) => good(at) && good(price));
}
