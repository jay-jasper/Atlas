// 用户自己的东西：自选、到价提醒、偏好。
import { look, say, toast } from "atlas-sdk";
import { signal } from "nsh";
import { saved } from "../shared/saved";
import { catalog, type Coin, FIRST } from "./catalog";
import { type Money, signOf } from "./money";
import { roundPrice } from "./prices";
import type { Quote } from "./source";

export interface Alert {
  id: string;
  coin: string;
  price: number;
  /** 价是按哪种钱定的，以后也按它判断，和现在显示什么钱无关。没写的是美元。 */
  money?: Money;
  /** 涨到，还是跌到。 */
  above: boolean;
  /** 从什么时候开始看，更早的价不算。 */
  since: number;
  on: boolean;
}
/** 红涨绿跌、绿涨红跌、不用颜色。 */
export type Tint = "red" | "green" | "none";
interface Prefs {
  /** 没选过的跟着语言。 */
  tint?: Tint;
  /** 图标旁写哪几个币。 */
  bar: string[];
  /** 只留图标。 */
  bare: boolean;
  /** 图标旁写什么；没选过的只写价格。 */
  beside?: Beside;
  /** 价格用哪种钱显示；没选过的是美元。 */
  money?: Money;
}
/** 只写价格、只写涨跌、两样都写。 */
export type Beside = "price" | "change" | "both";
export const MOST_BAR = 3;
/** 再多就不是自选了，也免得一次问太多。 */
export const MOST = 60;

export const coins = saved<Coin[]>("coins", FIRST);
export const alerts = saved<Alert[]>("alerts", []);
export const prefs = saved<Prefs>("prefs", { bar: [], bare: false });
export const ready = Promise.all([coins.ready, alerts.ready, prefs.ready]);
ready.catch(() => {}); // 读不到时 `saved` 已经写进日志

export const change = (next: Partial<Prefs>) => prefs.set({ ...prefs(), ...next });
export const beside = (): Beside => prefs().beside ?? "price";
export const tint = (): Tint => prefs().tint ?? (look().chinese ? "red" : "green");
/** 图标旁写的，没挑过就写第一个。 */
export const barCoins = (): Coin[] => {
  const picked = coins().filter((one) => prefs().bar.includes(one.id)).slice(0, MOST_BAR);
  return picked.length ? picked : coins().slice(0, 1);
};
/** 放到图标旁或拿掉，最少一个，最多三个。 */
export function pickBar(id: string): Promise<void> {
  const now = barCoins().map((one) => one.id);
  const next = now.includes(id) ? now.filter((one) => one !== id) : [...now, id];
  return next.length && next.length <= MOST_BAR ? change({ bar: next }) : Promise.resolve();
}

export const has = (coin: Coin) => coins().some((one) => one.id === coin.id || (coin.pair !== undefined && one.pair === coin.pair));
export async function add(coin: Coin): Promise<void> {
  if (has(coin)) return;
  if (coins().length >= MOST) return toast(say(`最多可添加 ${MOST} 个，请先移除几个`, `You can keep up to ${MOST}. Remove a few first`), true);
  await coins.set([...coins(), coin]);
}
/** 刚删掉的，能放回原来的位置。只取消了提醒的，币还在。 */
export const gone = signal<{ coin: Coin; at: number; alerts: Alert[]; bar: boolean } | null>(null);
export async function remove(id: string): Promise<void> {
  const at = coins().findIndex((one) => one.id === id);
  if (at < 0) return;
  const lost = { coin: coins()[at]!, at, alerts: alerts().filter((one) => one.coin === id), bar: prefs().bar.includes(id) };
  await coins.set(coins().filter((one) => one.id !== id));
  gone.set(lost);
  if (lost.alerts.length) await alerts.set(alerts().filter((one) => one.coin !== id));
  if (lost.bar) await change({ bar: prefs().bar.filter((one) => one !== id) });
}
export async function putBack(): Promise<void> {
  const lost = gone();
  if (!lost) return;
  gone.set(null);
  if (!has(lost.coin)) await coins.set([...coins().slice(0, lost.at), lost.coin, ...coins().slice(lost.at)]);
  // 删掉的这段时间里到过价的不算
  if (lost.alerts.length) await alerts.set([...alerts(), ...lost.alerts.map((one) => ({ ...one, since: Date.now() }))]);
  if (lost.bar && prefs().bar.length < MOST_BAR) await change({ bar: [...prefs().bar, lost.coin.id] });
}
export function moved<T>(all: T[], from: number, to: number): T[] {
  const next = [...all];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
export async function move(from: number, to: number): Promise<void> {
  if (from !== to && coins()[from] && coins()[to]) await coins.set(moved(coins(), from, to));
}
/** 名录更新以后，给只认得一家的补上交易对。 */
export async function learn(): Promise<void> {
  const known = new Map(catalog().map((one) => [one.id, one]));
  const next = coins().map((one) => (one.pair ? one : { ...one, pair: known.get(one.id)?.pair }));
  if (next.some((one, i) => one.pair !== coins()[i]!.pair)) await coins.set(next);
}

/** 比现在高就是等它涨到，低就是等它跌到，不用用户再选。 */
export const aim = (price: number, now: number) => price > now;
export const moneyOf = (one: Alert): Money => one.money ?? "USD";
/** `price` 和 `now` 都按 `money` 算。 */
export async function remind(coin: string, price: number, now: number, money: Money = "USD"): Promise<void> {
  const same = (one: Alert) => one.coin === coin && one.price === price && moneyOf(one) === money;
  await alerts.set([...alerts().filter((one) => !same(one)), { id: crypto.randomUUID(), coin, price, money, above: aim(price, now), since: Date.now(), on: true }]);
}
export async function forget(id: string): Promise<void> {
  const lost = alerts().find((one) => one.id === id);
  const coin = coins().find((one) => one.id === lost?.coin);
  await alerts.set(alerts().filter((one) => one.id !== id));
  if (lost && coin) gone.set({ coin, at: 0, alerts: [lost], bar: false });
}
/** 到了价的。只看给进来的现价，没有现价的不算，过去到过也不补。`timesOf` 是 1 美元等于多少，不知道的也不算。 */
export const due = (all: Alert[], quoteOf: (coin: string) => Quote | undefined, timesOf: (money: Money) => number | null = (money) => (money === "USD" ? 1 : null)): Alert[] => all.filter((one) => {
  const quote = one.on ? quoteOf(one.coin) : undefined;
  const times = timesOf(moneyOf(one));
  return quote !== undefined && times !== null && quote.at >= one.since && (one.above ? quote.price * times >= one.price : quote.price * times <= one.price);
});
/** 提醒总写着是哪种钱。 */
export const alertPrice = (one: Alert) => signOf(moneyOf(one)) + roundPrice(one.price);
export const sayAlert = (one: Alert) => (one.above ? say(`涨到 ${alertPrice(one)}`, `Rises to ${alertPrice(one)}`) : say(`跌到 ${alertPrice(one)}`, `Falls to ${alertPrice(one)}`));
