// 现在用哪种钱显示，什么时候问 Atlas 要汇率。只用美元时一次都不问。
import { type Rates, rates, say } from "atlas-sdk";
import { cleanup, computed, effect, signal, untracked } from "nsh";
import { dayText, type Money, moneyText, rateTroubleOf, type Shown, showing, timesOf } from "./money";
import { alerts, moneyOf, prefs } from "./store";

const M = 60_000;
/** `undefined` 是还没问到，`null` 是问了没有。 */
const table = signal<Rates | null | undefined>(undefined);
let asking = false;
let askedAt = 0;

const want = (): Money => prefs().money ?? "USD";
const waiting = () => alerts().filter((one) => one.on).map(moneyOf);
const needed = computed(() => want() !== "USD" || waiting().some((one) => one !== "USD"));

async function ask(): Promise<void> {
  const now = table();
  // Atlas 自己 6 小时才下载一次；没有或旧了就每分钟再看看
  if (asking || (now && !now.old && Date.now() - askedAt < 30 * M)) return;
  asking = true;
  try {
    const next = await rates.now();
    askedAt = Date.now();
    // 有过的留着用，日期照写
    if (next || !now) table.set(next);
  } catch (error) {
    console.warn(String(error));
    if (!now) table.set(null);
  } finally {
    asking = false;
  }
}
/** `on` 时一直留意着汇率。写在界面里的，界面关了就停。 */
export function keepRates(on: () => boolean): void {
  effect(() => {
    if (!on() || !needed()) return;
    untracked(() => void ask());
    const timer = setInterval(() => void ask(), M);
    cleanup(() => clearInterval(timer));
  });
}

export const shown = computed<Shown>(() => showing(want(), table()));
/** 美元价写成正在用的那种钱。 */
export const show = (usd: number | null | undefined, write?: (n: number) => string) => moneyText(usd, shown(), write);
export const timesNow = (code: Money) => timesOf(code, table());
export const rateDay = () => dayText(table()?.date ?? "", Date.now());
/** 用的哪天的汇率。没在换算是 `null`。 */
export const rateLine = (): string | null => shown().code === "USD" ? null
  : say(`按欧洲央行 ${rateDay()}的参考汇率换算，不是交易所的价`, `Converted at the ECB reference rate for ${rateDay()}, not an exchange price`);
export const rateTrouble = () => rateTroubleOf(want(), waiting(), table(), Date.now());
