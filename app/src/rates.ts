// 汇率：欧洲央行每个工作日公布一次。用户第一次换算货币时才下载，下载的是整张表，不带用户换的是什么。
import { Search } from "atlas-native";
import { signal, Storage } from "nsh";

const SOURCE = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml";
const KEY = "rates";
const FRESH_MS = 6 * 3600_000;
const RETRY_MS = 60_000;
const DAY_MS = 86_400_000;
/** 遇上长假，央行也不会停这么多天。 */
const LONG_DAYS = 7;

/** 换了一批就加一，让正在显示的答案重新算。 */
export const ratesChanged = signal(0);
let at = 0;
let tried = 0;
let kept: { date: string; of: Record<string, string> } | null = null;
/** 正在下载。几处一起要时，等同一次。 */
let loading: Promise<void> | undefined;

export function readRates(text: string): { date: string; of: Record<string, string> } | null {
  const date = /time=['"](\d{4}-\d{2}-\d{2})['"]/.exec(text)?.[1];
  const of = Object.fromEntries([...text.matchAll(/currency=['"]([A-Z]{3})['"]\s+rate=['"](\d+(?:\.\d+)?)['"]/g)].map((m) => [m[1]!, m[2]!]));
  return date && of.USD ? { date, of } : null;
}
function use(found: { date: string; of: Record<string, string> }): void {
  kept = found;
  Search.setRates(found.date, found.of);
  ratesChanged.update((n) => n + 1);
}
export async function loadRates(): Promise<void> {
  try {
    const saved = JSON.parse((await Storage.getItem(KEY)) ?? "null") as { at: number; date: string; of: Record<string, string> } | null;
    if (!saved) return;
    at = saved.at;
    use({ date: saved.date, of: saved.of });
  } catch {
    at = 0; // 坏了就重新下载
  }
}
/** 要用汇率时调。旧的先用着，新的到了再换。 */
export function freshRates(): Promise<void> {
  const now = Date.now();
  if (loading) return loading;
  if (now - at < FRESH_MS || now - tried < RETRY_MS) return Promise.resolve();
  tried = now;
  return (loading = download(now).finally(() => (loading = undefined)));
}
async function download(now: number): Promise<void> {
  try {
    const response = await fetch(SOURCE, { signal: AbortSignal.timeout(20_000) });
    const found = response.ok ? readRates(await response.text()) : null;
    if (!found) throw new Error(String(response.status));
    at = now;
    void Storage.setItem(KEY, JSON.stringify({ at, ...found }));
    use(found);
  } catch (error) {
    console.warn(`汇率：${String(error)}`);
  }
}

/** 给工具的，和 `atlas-sdk` 的 `Rates` 对应。 */
export interface ToolRates { base: "EUR"; date: string; of: Record<string, number>; checked: number; old: boolean }
/** 过时了没有：一天多没连上，或者表上的日子太早。周末和假日央行不公布，日子早几天是正常的。 */
export const isOld = (date: string, checked: number, now: number) => now - checked > DAY_MS || now - Date.parse(date) > LONG_DAYS * DAY_MS;
/** 工具要汇率。先试着换新的，连不上就给上次的；从没拿到过是 `null`。 */
export async function ratesForTool(): Promise<ToolRates | null> {
  await freshRates();
  if (!kept) return null;
  const of = Object.fromEntries(Object.entries(kept.of).map(([code, rate]) => [code, Number(rate)]));
  return { base: "EUR", date: kept.date, of: { EUR: 1, ...of }, checked: at, old: isOld(kept.date, at, Date.now()) };
}
