// 能加哪些币。名称和排位来自 CoinPaprika，能不能在 Binance 看来自 Binance。
// 同一个代号常有好几个不同的币，两边价格也对得上，才当成同一个。
import { signal } from "nsh";
import { saved } from "../shared/saved";
import { binancePairs, type Coin24, paprikaAll } from "./source";

export interface Coin {
  /** CoinPaprika 的编号，不会重；没有的用交易对。 */
  id: string;
  symbol: string;
  /** 空的是只有代号。 */
  name: string;
  /** 市值排第几。 */
  rank?: number;
  /** Binance 的交易对，例如 `BTCUSDT`。 */
  pair?: string;
  paprika?: string;
}
export const FIRST: Coin[] = [
  { id: "btc-bitcoin", symbol: "BTC", name: "Bitcoin", rank: 1, pair: "BTCUSDT", paprika: "btc-bitcoin" },
  { id: "eth-ethereum", symbol: "ETH", name: "Ethereum", rank: 2, pair: "ETHUSDT", paprika: "eth-ethereum" },
  { id: "sol-solana", symbol: "SOL", name: "Solana", rank: 7, pair: "SOLUSDT", paprika: "sol-solana" },
];
/** 中文里常用的叫法，两家都没有。 */
const CHINESE: Record<string, string> = {
  "btc-bitcoin": "比特币", "eth-ethereum": "以太坊", "usdt-tether": "泰达币", "bnb-binance-coin": "币安币", "xrp-xrp": "瑞波币", "doge-dogecoin": "狗狗币", "ltc-litecoin": "莱特币",
  "shib-shiba-inu": "柴犬币", "trx-tron": "波场", "dot-polkadot": "波卡", "ada-cardano": "艾达币", "bch-bitcoin-cash": "比特币现金", "etc-ethereum-classic": "以太坊经典", "xlm-stellar": "恒星币",
  "avax-avalanche": "雪崩", "eos-eos": "柚子",
};
export const nameOf = (coin: Coin, chinese: boolean) => (chinese && CHINESE[coin.id]) || coin.name;

const QUOTE = "USDT";
/** 两边取价差几分钟，差一点正常。 */
const NEAR = 0.03;
const alike = (a: string, b: string) => {
  const [x, y] = [a.toLowerCase(), b.toLowerCase()];
  return x.startsWith(y) || y.startsWith(x);
};
/** 这一对是哪个币。对上好几个又分不出主次时宁可不认，只写代号。 */
export function match(price: number, all: Coin24[]): Coin24 | undefined {
  const near = all.filter((one) => Math.abs(one.quotes.USD.price / price - 1) < NEAR).sort((a, b) => a.rank - b.rank);
  const first = near[0];
  return first && near.slice(1).some((one) => one.rank < first.rank * 2 && !alike(one.name, first.name)) ? undefined : first;
}
export function build(rows: Coin24[], prices: Record<string, number>): Coin[] {
  const by = new Map<string, Coin24[]>();
  for (const one of rows) by.set(one.symbol.toUpperCase(), [...(by.get(one.symbol.toUpperCase()) ?? []), one]);
  const pairs = new Map<string, string>();
  const alone: Coin[] = [];
  for (const [pair, price] of Object.entries(prices)) {
    if (!pair.endsWith(QUOTE) || !(price > 0)) continue;
    const symbol = pair.slice(0, -QUOTE.length);
    const found = match(price, by.get(symbol) ?? []);
    if (found) pairs.set(found.id, pair);
    else alone.push({ id: pair, symbol, name: "", pair });
  }
  return [...rows.map((one): Coin => ({ id: one.id, symbol: one.symbol, name: one.name, rank: one.rank, pair: pairs.get(one.id), paprika: one.id })), ...alone];
}

const MOST = 60;
export function find(all: Coin[], text: string): Coin[] {
  const typed = text.trim().toLowerCase();
  const bare = typed.replace(/[/\s-]?usdt$/, "") || typed;
  const score = (coin: Coin) => {
    const [symbol, name, chinese] = [coin.symbol.toLowerCase(), coin.name.toLowerCase(), CHINESE[coin.id] ?? ""];
    if (symbol === bare || name === typed || chinese === typed) return 0;
    if (symbol.startsWith(bare) || name.startsWith(typed) || chinese.startsWith(typed)) return 1;
    return symbol.includes(bare) || name.includes(typed) || chinese.includes(typed) ? 2 : 3;
  };
  return all.map((coin) => ({ coin, score: score(coin) })).filter((one) => one.score < 3)
    .sort((a, b) => a.score - b.score || Number(!a.coin.pair) - Number(!b.coin.pair) || (a.coin.rank ?? 9e9) - (b.coin.rank ?? 9e9)).slice(0, MOST).map((one) => one.coin);
}

const kept = saved<{ at: number; coins: Coin[] }>("catalog", { at: 0, coins: [] });
export const catalog = () => kept().coins;
export const looking = signal<"idle" | "busy" | "failed">("idle");
const DAY = 24 * 3600_000;
let failedAt = 0;
const HOUR = 3600_000;
/** 用户要加币时才下载，一天最多一次。只要到一家的也先用着，过一小时再补全。 */
export async function freshCatalog(): Promise<void> {
  const { at } = await kept.ready.then(() => kept());
  if (looking() === "busy" || Date.now() - at < DAY || Date.now() - failedAt < 30_000) return;
  looking.set("busy");
  const [rows, prices] = await Promise.allSettled([paprikaAll(), binancePairs()]);
  const both = rows.status === "fulfilled" && prices.status === "fulfilled";
  if (!both) failedAt = Date.now();
  if (both || (!catalog().length && (rows.status === "fulfilled" || prices.status === "fulfilled"))) {
    await kept.set({ at: both ? Date.now() : Date.now() - DAY + HOUR, coins: build(rows.status === "fulfilled" ? rows.value.rows : [], prices.status === "fulfilled" ? prices.value : {}) });
  }
  looking.set(both || catalog().length ? "idle" : "failed");
}
