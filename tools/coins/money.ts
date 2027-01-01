// 把美元价换成别的钱来显示。行情只有美元（USDT 当成美元），汇率是欧洲央行的参考价。这里只算和写字，什么时候取在 exchange.ts。
import { type Rates, say } from "atlas-sdk";
import { priceText } from "./prices";

/** 央行每天公布的里面常用的几种。没有新台币，央行不公布。 */
export const MONEYS = [
  { code: "USD", sign: "$", zh: "美元", en: "US dollars" }, { code: "CNY", sign: "¥", zh: "人民币", en: "Chinese yuan" }, { code: "HKD", sign: "HK$", zh: "港元", en: "Hong Kong dollars" },
  { code: "EUR", sign: "€", zh: "欧元", en: "euros" }, { code: "GBP", sign: "£", zh: "英镑", en: "British pounds" }, { code: "JPY", sign: "JP¥", zh: "日元", en: "Japanese yen" },
  { code: "KRW", sign: "₩", zh: "韩元", en: "South Korean won" }, { code: "SGD", sign: "S$", zh: "新加坡元", en: "Singapore dollars" }, { code: "AUD", sign: "A$", zh: "澳元", en: "Australian dollars" },
  { code: "CAD", sign: "C$", zh: "加元", en: "Canadian dollars" }, { code: "CHF", sign: "CHF ", zh: "瑞士法郎", en: "Swiss francs" }, { code: "INR", sign: "₹", zh: "印度卢比", en: "Indian rupees" },
] as const;
export type Money = (typeof MONEYS)[number]["code"];
const of = (code: Money) => MONEYS.find((one) => one.code === code) ?? MONEYS[0];
export const signOf = (code: Money): string => of(code).sign;
export const moneyName = (code: Money): string => say(of(code).zh, of(code).en);

const good = (n: number | undefined): n is number => n !== undefined && Number.isFinite(n) && n > 0;
/** 1 美元等于多少。不知道是 `null`，不能当成 1。 */
export function timesOf(code: Money, rates: Rates | null | undefined): number | null {
  if (code === "USD") return 1;
  const [usd, to] = [rates?.of.USD, rates?.of[code]];
  return good(usd) && good(to) ? to / usd : null;
}

/** 正用着的：符号和倍数总是一对，不会一个是人民币一个是美元。 */
export interface Shown { code: Money; sign: string; times: number }
/** 选的就是美元，不用写符号。 */
export const DOLLARS: Shown = { code: "USD", sign: "", times: 1 };
/** 换不了就整个退回美元，这时写上 `$`，免得当成选的那种钱。 */
export function showing(want: Money, rates: Rates | null | undefined): Shown {
  if (want === "USD") return DOLLARS;
  const times = timesOf(want, rates);
  return times === null ? { ...DOLLARS, sign: "$" } : { code: want, sign: signOf(want), times };
}
/** 换算出来的上万就不写小数：汇率本身只有五位准，写了也是假的。 */
const digits = (n: number, code: Money) => (code !== "USD" && n >= 10_000 ? priceText(Math.round(n)).replace(/\.00$/, "") : priceText(n));
export function moneyText(usd: number | null | undefined, shown: Shown, write = (n: number) => digits(n, shown.code)): string {
  const text = usd === null || usd === undefined ? "–" : write(usd * shown.times);
  return text === "–" ? text : shown.sign + text;
}
/** 复制出去的，和看到的是同一个数，不带符号和千分位。 */
export const plainMoney = (usd: number, shown: Shown) => digits(usd * shown.times, shown.code).replaceAll(",", "");

/** `2026-12-30` 写成 12 月 30 日，不是今年的带上年份。 */
export function dayText(date: string, now: number): string {
  const [year = 0, month = 1, day = 1] = date.split("-").map(Number);
  const far = year !== new Date(now).getFullYear();
  return say(`${far ? `${year} 年 ` : ""}${month} 月 ${day} 日`, `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][month - 1]} ${day}${far ? `, ${year}` : ""}`);
}
/** 汇率不对劲时要告诉用户的一句话。`rates` 是 `undefined` 是还没问到，先不说。`waiting` 是等着的提醒用了哪几种钱。 */
export function rateTroubleOf(want: Money, waiting: Money[], rates: Rates | null | undefined, now: number): string | null {
  if (rates === undefined) return null;
  const others = [...new Set(waiting)].filter((one) => one !== "USD");
  const names = (all: Money[]) => all.map(moneyName).join(say("、", ", "));
  const missing = others.filter((one) => timesOf(one, rates) === null);
  const lines: string[] = [];
  if (timesOf(want, rates) === null) lines.push(say(`无法获取${moneyName(want)}的汇率，暂时显示美元`, `No exchange rate for ${moneyName(want)} yet, so prices are in US dollars`));
  if (missing.length) lines.push(say(`以${names(missing)}设置的提醒，获取汇率后才会生效`, `Alerts in ${names(missing)} won’t work until there’s a rate`));
  if (lines.length) return lines.join(say("。", ". "));
  if (!rates?.old || (want === "USD" && !others.length)) return null;
  const day = dayText(rates.date, now);
  return want === "USD" ? say(`汇率停留在 ${day}，已过期，以${names(others)}设置的提醒可能不准确`, `The exchange rate is from ${day} and out of date, so alerts in ${names(others)} may be off`)
    : say(`汇率停留在 ${day}，已过期，换算为${moneyName(want)}的价格可能不准确`, `The exchange rate is from ${day} and out of date, so prices in ${moneyName(want)} may be off`);
}
