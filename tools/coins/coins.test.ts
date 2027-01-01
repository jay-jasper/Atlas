import { expect, test } from "nsh/test";
import { barNow, menuOf } from "./bar";
import { build, type Coin, find } from "./catalog";
import { DOLLARS, moneyText, plainMoney, rateTroubleOf, showing, timesOf } from "./money";
import { amountText, changeText, plainPrice, priceText, readPrice, roundPrice, shortPrice } from "./prices";
import { after, away, best, type Coin24, fresh, type Quote, readBinance, readCandles, readPaprika, Refused, WELL, whyOf } from "./source";
import { type Alert, due, moved, sayAlert } from "./store";

const M = 60_000, H = 60 * M;
const now = 1_798_617_116_000;

test("价格：大的有千分位，小的留有效数字，不用科学计数法", () => {
  const all: [number | undefined, string][] = [
    [48608.99, "48,608.99"], [1234567.891, "1,234,567.89"], [999.999, "1,000.00"], [100, "100.00"], [48.4321, "48.432"], [2.13, "2.1300"], [0.99996, "1.0000"], [0.5, "0.5000"], [0.032371, "0.03237"],
    [0.00001234, "0.00001234"], [0.00000384, "0.00000384"], [0.0000000012, "0.0000000012"], [0, "0.00"], [undefined, "–"], [NaN, "–"],
  ];
  expect(all.map(([n]) => priceText(n))).toEqual(all.map(([, text]) => text));
  expect([shortPrice(48608.99), shortPrice(999.5), shortPrice(2.134), shortPrice(0.00000384)]).toEqual(["48,609", "999.50", "2.13", "0.00000384"]);
  expect(plainPrice(1234567.891)).toBe("1234567.89");
  expect([50000, 0.00001234, 1.5, 100].map(roundPrice)).toEqual(["50,000", "0.00001234", "1.5", "100"]);
});
test("涨跌总有正负号；成交额按语言写；写进来的价认得出", () => {
  expect([2.128, -0.179, 0.001, -0.004, 0, undefined].map(changeText)).toEqual(["+2.13%", "−0.18%", "0.00%", "0.00%", "0.00%", "–"]);
  expect([amountText(942587835, true), amountText(9979469, true), amountText(942587835, false), amountText(9817456337, false), amountText(812, false)]).toEqual(["9.43 亿", "998 万", "943M", "9.82B", "812"]);
  expect(["50,000", "$0.00001234", " 5万 ", "1.5k", ".5", "0", "-3", "abc", "", "1.2.3"].map((text) => readPrice(text))).toEqual([50000, 0.00001234, 50000, 1500, 0.5, null, null, null, null, null]);
});

const binance = (more = {}): Quote => ({ price: 100, change: 1, volume: 1, at: now, from: "binance", ...more });
const paprika = (more = {}): Quote => ({ price: 101, change: 1, volume: 1, at: now - 6 * M, from: "paprika", ...more });
test("两家的报价：没过时的优先，都没过时用 Binance，都过时用新的", () => {
  expect(best(binance(), paprika(), now)?.from).toBe("binance");
  expect(best(binance({ at: now - 3 * M }), paprika(), now)?.from).toBe("paprika");
  expect(best(binance({ at: now - H }), paprika({ at: now - 2 * H }), now)?.from).toBe("binance");
  expect(best(binance({ at: now - 2 * H }), paprika({ at: now - H }), now)?.from).toBe("paprika");
  expect([best(undefined, paprika(), now)?.from, best(undefined, undefined, now)]).toEqual(["paprika", undefined]);
  expect([fresh(paprika(), now), fresh(binance({ at: now - 6 * M }), now)]).toEqual([true, false]);
});
test("读 Binance：停了的不当现价，没有价的不要", () => {
  const row = (symbol: string, closeTime: number, lastPrice = "0.00000384") => ({ symbol, lastPrice, priceChangePercent: "2.128", highPrice: "0.00000385", lowPrice: "0.00000369", quoteVolume: "9979469.7", closeTime });
  // 服务器的钟和这台电脑差五分钟，不影响
  const all = readBinance([row("PEPEUSDT", now), row("SLOWUSDT", now - 20 * M), row("HALTUSDT", now - 5 * H), row("NONEUSDT", now, "0.00")], now, now + 5 * M);
  expect(Object.keys(all)).toEqual(["PEPEUSDT", "SLOWUSDT", "HALTUSDT"]);
  expect([all.PEPEUSDT!.price, all.PEPEUSDT!.change, fresh(all.SLOWUSDT!, now + 5 * M), fresh(all.HALTUSDT!, now + 5 * M)]).toEqual([0.00000384, 2.128, true, false]);
  expect(readCandles([[now - H, "1", "3", "1", "2", "9", now - 1], [now, "2", "3", "1", "2.5", "9", now + H]], now + M)).toEqual([[now - H, 1], [now - 1, 2], [now + M, 2.5]]);
});
const coin = (id: string, symbol: string, name: string, rank: number, price: number): Coin24 => ({
  id, symbol, name, rank, last_updated: new Date(now - 4 * M).toISOString(), quotes: { USD: { price, volume_24h: 5, percent_change_30m: 0, percent_change_1h: 0, percent_change_6h: 0, percent_change_12h: 100, percent_change_24h: -50 } },
});
test("读 CoinPaprika：时间用它写的，小图从几个涨跌里算", () => {
  const quote = readPaprika(coin("btc-bitcoin", "BTC", "Bitcoin", 1, 100), now, now)!;
  expect([quote.at, quote.path![0], quote.path![1], quote.path!.at(-1)]).toEqual([now - 4 * M, [now - 4 * M - 24 * H, 200], [now - 4 * M - 12 * H, 50], [now - 4 * M, 100]]);
  expect(readPaprika(coin("x", "X", "X", 1, 0), now, now)).toBe(null);
});

test("换来源：地区不让用马上换，断一次不换，对方让等就等够", () => {
  expect([451, 429, 418, 402, 500, 403].map(whyOf)).toEqual(["region", "limit", "limit", "limit", "down", "down"]);
  const region = after(WELL, new Refused("region"), now);
  expect([away(region, now), region.until - now >= H]).toEqual([true, true]);
  const once = after(WELL, new Refused("offline"), now);
  const twice = after(once, new Refused("offline"), now);
  expect([away(once, now), once.until - now, away(twice, now), twice.until - now]).toEqual([false, 10_000, true, 20_000]);
  let bad = twice;
  for (let i = 0; i < 20; i++) bad = after(bad, new Refused("down"), now);
  expect(bad.until - now).toBe(5 * M);
  const slow = after(WELL, new Refused("limit", 7000), now), banned = after(WELL, new Refused("limit", 3 * H), now);
  expect([slow.until - now, away(slow, now), banned.until - now, away(banned, now)]).toEqual([M, false, 3 * H, true]);
});

test("同代号的不混：价对得上才算同一个，分不清就只写代号", () => {
  const rows = [coin("sol-solana", "SOL", "Solana", 7, 60), coin("sol-binance-peg-sol", "SOL", "Binance-Peg SOL", 276, 60.01), coin("hot-hydro", "HOT", "Hydro Protocol", 90, 9), coin("hot-holo", "HOT", "Holo", 324, 0.00027), coin("mmt-memusic", "MMT", "MeMusic", 311, 0.1514), coin("mmt-momentum", "MMT", "Momentum", 404, 0.1515), coin("okb-okb", "OKB", "OKB", 40, 50)];
  const all = build(rows, { SOLUSDT: 60.02, HOTUSDT: 0.000271, MMTUSDT: 0.1515, NVDABUSDT: 190, SOLBTC: 0.001 });
  const pairs = Object.fromEntries(all.filter((one) => one.pair).map((one) => [one.pair, one.id]));
  expect(pairs).toEqual({ SOLUSDT: "sol-solana", HOTUSDT: "hot-holo", MMTUSDT: "MMTUSDT", NVDABUSDT: "NVDABUSDT" });
  expect(find(all, "sol").map((one) => one.id)).toEqual(["sol-solana", "sol-binance-peg-sol"]);
  expect([find(all, "SOL/USDT")[0]!.id, find(all, "momentum")[0]!.id, find(all, "没有的").length]).toEqual(["sol-solana", "mmt-momentum", 0]);
  const btc: Coin = { id: "btc-bitcoin", symbol: "BTC", name: "Bitcoin" };
  expect(find([btc], "比特币")).toEqual([btc]);
});

test("提醒：涨到或跌到才算，关掉的、没有现价的、设好以前的价都不算", () => {
  const alert = (more: Partial<Alert>): Alert => ({ id: "a", coin: "btc", price: 100, above: true, since: now - M, on: true, ...more });
  const with_ = (quote: Quote | undefined) => (one: Alert) => due([one], () => quote).length;
  const at = with_(binance({ price: 100 }));
  expect([at(alert({})), at(alert({ price: 100.01 })), at(alert({ above: false })), at(alert({ above: false, price: 99 })), at(alert({ on: false })), at(alert({ since: now + 1 })), with_(undefined)(alert({}))]).toEqual([1, 0, 1, 0, 0, 0, 0]);
});
const table = { base: "EUR" as const, date: "2026-12-30", of: { EUR: 1, USD: 1.25, CNY: 8.5, KRW: 1750, JPY: undefined }, checked: now, old: false };
test("换算：先到欧元再到要的钱；没有汇率就整个退回美元，符号跟着数走", () => {
  expect([timesOf("CNY", table), timesOf("EUR", table), timesOf("USD", null), timesOf("JPY", table), timesOf("CNY", null), timesOf("CNY", { ...table, of: { CNY: 8.5, USD: 0 } })]).toEqual([6.8, 0.8, 1, null, null, null]);
  const [yuan, won, none, lacks] = [showing("CNY", table), showing("KRW", table), showing("CNY", null), showing("JPY", table)];
  expect([yuan, won, none, lacks, DOLLARS].map((one) => moneyText(48608.99, one))).toEqual(["¥330,541", "₩68,052,586", "$48,608.99", "$48,608.99", "48,608.99"]);
  // 极小的价不变成零，也不用科学计数法
  expect([moneyText(0.00000384, yuan), moneyText(0.0000000012, yuan), moneyText(0.00000384, showing("EUR", table)), moneyText(1.0001, yuan), moneyText(undefined, yuan), moneyText(NaN, yuan)]).toEqual(["¥0.00002611", "¥0.00000000816", "€0.000003072", "¥6.8007", "–", "–"]);
  expect([plainMoney(48608.99, yuan), plainMoney(48608.99, none), plainMoney(0.00000384, yuan)]).toEqual(["330541", "48608.99", "0.00002611"]);
  expect(barNow([{ symbol: "BTC", quote: binance({ price: 48608.99 }) }], "", "price", yuan).parts![1]).toEqual({ text: "BTC ¥330,541", wide: "BTC ¥000,000" });
});
test("汇率的话：没问到先不说，没有、过时才说，提醒受影响也说", () => {
  const old = { ...table, date: "2026-12-10", old: true };
  expect([rateTroubleOf("CNY", [], undefined, now), rateTroubleOf("CNY", ["USD"], table, now), rateTroubleOf("USD", ["USD"], old, now), rateTroubleOf("USD", [], null, now)]).toEqual([null, null, null, null]);
  expect(rateTroubleOf("CNY", [], null, now)).toBe("无法获取人民币的汇率，暂时显示美元");
  expect(rateTroubleOf("JPY", ["CNY"], table, now)).toBe("无法获取日元的汇率，暂时显示美元");
  expect(rateTroubleOf("USD", ["CNY", "CNY"], null, now)).toBe("以人民币设置的提醒，获取汇率后才会生效");
  expect(rateTroubleOf("CNY", [], old, now)).toBe("汇率停留在 12 月 10 日，已过期，换算为人民币的价格可能不准确");
  expect(rateTroubleOf("USD", ["CNY"], { ...old, date: "2025-12-10" }, now)).toBe("汇率停留在 2025 年 12 月 10 日，已过期，以人民币设置的提醒可能不准确");
});
test("提醒按自己的钱判断：没汇率不响，写了别的钱的符号不认", () => {
  const one = (more: Partial<Alert>): Alert => ({ id: "a", coin: "btc", price: 600, above: true, since: 0, on: true, ...more });
  const rings = (alert: Alert, rates: typeof table | null) => due([alert], () => binance({ price: 100 }), (money) => timesOf(money, rates)).length;
  expect([rings(one({ money: "CNY" }), table), rings(one({ money: "CNY", price: 700 }), table), rings(one({ money: "CNY", above: false }), null), rings(one({}), table), rings(one({ price: 90 }), null)]).toEqual([1, 0, 0, 0, 1]);
  expect([sayAlert(one({ money: "CNY" })), sayAlert(one({})), sayAlert(one({ money: "JPY", above: false }))]).toEqual(["涨到 ¥600", "涨到 $600", "跌到 JP¥600"]);
  expect([readPrice("¥5万", "¥"), readPrice("￥600", "¥"), readPrice("600", "¥"), readPrice("$600", "¥"), readPrice("¥600"), readPrice("CHF 600", "CHF ")]).toEqual([50000, 600, 600, null, null, 600]);
});
test("排序、菜单栏：换位置，最少留一个最多三个，每项有图标，没现价写横线", () => {
  expect([moved(["a", "b", "c"], 0, 2), moved(["a", "b", "c"], 2, 0)]).toEqual([["b", "c", "a"], ["c", "a", "b"]]);
  const coins = ["a", "b", "c", "d"].map((id): Coin => ({ id, symbol: id.toUpperCase(), name: "" }));
  type Item = { title?: string; symbol?: string; off?: boolean; items?: Item[] };
  const picks = (picked: string[]) => (menuOf(coins, picked, false, []) as Item[]).find((one) => one.items)!.items!.map((one) => one.off);
  expect([picks(["a"]), picks(["a", "b", "c"])]).toEqual([[true, false, false, false], [false, false, false, true]]);
  const flat = (all: Item[]): Item[] => all.flatMap((one) => (typeof one === "string" ? [] : [one, ...flat(one.items ?? [])]));
  expect(flat(menuOf(coins, ["a"], true, [{ id: "x", coin: "a", price: 5, above: true, since: 0, on: true }]) as Item[]).filter((one) => !one.symbol)).toEqual([]);
  expect(barNow([{ symbol: "BTC", quote: binance({ price: 48608.99 }) }, { symbol: "ETH", quote: null }], "").parts).toEqual([{ icon: "assets/bar.svg" }, { text: "BTC 48,609", wide: "BTC 00,000" }, { text: "ETH –", wide: "ETH –" }]);
  const quotes = [{ symbol: "BTC", quote: binance({ price: 48608.99, change: -0.179 }) }, { symbol: "X", quote: binance({ price: 2, change: 123.4 }) }, { symbol: "ETH", quote: null }];
  expect(barNow(quotes, "", "change").parts!.slice(1)).toEqual([{ text: "BTC", wide: "BTC" }, { text: "−0.18%", wide: "+00.00%" }, { text: "X", wide: "X" }, { text: "+123.40%", wide: "+000.00%" }, { text: "ETH –", wide: "ETH –" }]);
  expect(barNow(quotes, "", "both").parts!.slice(1, 3)).toEqual([{ text: "BTC 48,609", wide: "BTC 00,000" }, { text: "−0.18%", wide: "+00.00%" }]);
  const colored = (way: "red" | "green") => barNow(quotes, "", "change", DOLLARS, way).parts!.flatMap((one) => one.color ?? []);
  expect([colored("red"), colored("green")]).toEqual([["green", "red"], ["red", "green"]]);
});
