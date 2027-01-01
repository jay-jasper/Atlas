// 菜单栏：图标旁写一到三个币的价或涨跌，也能只留图标。旧价不写出来，写横线。
import { type BarContent, type BarItem, type BarPart, menuBar, say } from "atlas-sdk";
import { effect } from "nsh";
import type { Coin } from "./catalog";
import { rateLine, rateTrouble, show, shown as money } from "./exchange";
import { agoText, hurry, liveOf, paprikaShown, quoteOf, trouble } from "./market";
import { DOLLARS, moneyText, type Shown } from "./money";
import { changeText, shortPrice } from "./prices";
import type { Quote } from "./source";
import { type Alert, alerts, barCoins, type Beside, beside, change, coins, forget, MOST_BAR, pickBar, prefs, sayAlert, type Tint, tint } from "./store";

const ICON = { icon: "assets/bar.svg" };
/** `null` 是没有现价。 */
export function barNow(shown: { symbol: string; quote: Quote | null }[], tip: string, what: Beside = "price", money: Shown = DOLLARS, way: Tint = "none"): BarContent {
  return {
    parts: [ICON, ...shown.flatMap(({ symbol, quote }): BarPart[] => {
      if (!quote) return [{ text: `${symbol} –`, wide: `${symbol} –` }];
      const [price, moved] = [moneyText(quote.price, money, shortPrice), changeText(quote.change)];
      const line = (price: string) => [symbol, ...(what === "change" ? [] : [price])].join(" ");
      // 只有涨跌上颜色，照用户定的红涨还是绿涨
      const color = way === "none" || !quote.change ? undefined : (quote.change > 0) === (way === "red") ? "red" : "green";
      // 数字换成最宽的，价在跳，旁边的图标不跟着挪；涨跌按两位数留，正负号来回变也不挪
      return [
        { text: line(price), wide: line(price.replace(/\d/g, "0")) },
        ...(what === "price" ? [] : [{ text: moved, wide: moved.length > 6 ? moved.replace(/\d/g, "0") : "+00.00%", ...(color && { color } as const) }]),
      ];
    })],
    tip,
  };
}
function tipNow(): string {
  if (prefs().bare) return say("币价，点击查看自选", "Coin prices. Click to see your list");
  const line = (coin: Coin) => {
    const [quote, live] = [quoteOf(coin), liveOf(coin)];
    return live ? `${coin.symbol} ${show(live.price)}  ${changeText(live.change)}` : quote ? say(`${coin.symbol} 暂无价格，${agoText(quote.at)}为 ${show(quote.price)}`, `${coin.symbol}: no current price, ${show(quote.price)} ${agoText(quote.at)}`) : `${coin.symbol} –`;
  };
  const [wrong, rate] = [trouble(), rateTrouble() ?? rateLine()];
  return [...(wrong ? [wrong.text] : []), ...(rate ? [rate] : []), ...coins().slice(0, 20).map(line), ...(paprikaShown() ? ["Powered by CoinPaprika"] : [])].join("\n");
}
export const BESIDES: { value: Beside; title: () => string; symbol: string }[] = [
  { value: "price", title: () => say("价格", "Price"), symbol: "dollarsign.circle" }, { value: "change", title: () => say("涨跌", "Change"), symbol: "percent" }, { value: "both", title: () => say("价格和涨跌", "Price and change"), symbol: "plusminus" },
];
export function menuOf(all: Coin[], picked: string[], bare: boolean, waiting: Alert[], what: Beside = "price"): BarItem[] {
  const symbolOf = (id: string) => all.find((one) => one.id === id)?.symbol ?? "";
  const pick = all.slice(0, 30).map((one) => {
    const on = picked.includes(one.id);
    return { title: one.symbol, symbol: on ? "checkmark.circle.fill" : "circle", on, off: on ? picked.length === 1 : picked.length >= MOST_BAR, id: `pick ${one.id}` };
  });
  return [
    { command: "board", symbol: "macwindow" }, { command: "list", symbol: "magnifyingglass" }, { title: say("立即更新", "Update now"), symbol: "arrow.clockwise", id: "now" }, "-",
    { title: say("仅显示图标", "Icon only"), symbol: bare ? "eye.slash" : "eye", on: bare, id: "bare" },
    ...(pick.length ? [{ title: say("图标旁显示的币种", "Coins next to the icon"), symbol: "list.bullet", items: pick }] : []),
    { title: say("显示内容", "Show price or change"), symbol: "textformat.123", items: BESIDES.map((one) => ({ title: one.title(), symbol: one.symbol, on: one.value === what, id: `beside ${one.value}` })) },
    ...(waiting.length ? ["-" as const, { title: say("待触发的提醒（点击取消）", "Active alerts (click to cancel)"), symbol: "bell", items: waiting.slice(0, 30).map((one) => ({ title: `${symbolOf(one.coin)} ${sayAlert(one)}`, symbol: one.above ? "arrow.up.right" : "arrow.down.right", id: `drop ${one.id}` })) }] : []),
  ];
}
export function keepBar(): void {
  menuBar.onItem((id) => {
    const [what, ...rest] = id.split(" ");
    if (what === "now") return hurry();
    if (what === "bare") return change({ bare: !prefs().bare });
    if (what === "beside") return change({ beside: rest[0] as Beside, bare: false });
    if (what === "pick") return pickBar(rest.join(" "));
    if (what === "drop") return forget(rest.join(" "));
  });
  effect(() => { if (menuBar.on()) menuBar.menu(menuOf(coins(), barCoins().map((one) => one.id), prefs().bare, alerts().filter((one) => one.on), beside())); });
  let said = "";
  effect(() => {
    if (!menuBar.on()) return void (said = "");
    const next = barNow(prefs().bare ? [] : barCoins().map((coin) => ({ symbol: coin.symbol, quote: liveOf(coin) ?? null })), tipNow(), beside(), money(), tint());
    const text = JSON.stringify(next);
    if (text !== said) menuBar.set(next);
    said = text;
  });
}
