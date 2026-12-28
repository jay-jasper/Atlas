// 汇率：欧洲央行每个工作日公布一次。用户第一次换算货币时才下载，下载的是整张表，不带用户换的是什么。
import { Search } from "atlas-native";
import { signal, Storage } from "nsh";

const SOURCE = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml";
const KEY = "rates";
const FRESH_MS = 6 * 3600_000;
const RETRY_MS = 60_000;

/** 换了一批就加一，让正在显示的答案重新算。 */
export const ratesChanged = signal(0);
let at = 0;
let tried = 0;

export function readRates(text: string): { date: string; of: Record<string, string> } | null {
  const date = /time=['"](\d{4}-\d{2}-\d{2})['"]/.exec(text)?.[1];
  const of = Object.fromEntries([...text.matchAll(/currency=['"]([A-Z]{3})['"]\s+rate=['"](\d+(?:\.\d+)?)['"]/g)].map((m) => [m[1]!, m[2]!]));
  return date && of.USD ? { date, of } : null;
}
function use(found: { date: string; of: Record<string, string> }): void {
  Search.setRates(found.date, found.of);
  ratesChanged.update((n) => n + 1);
}
export async function loadRates(): Promise<void> {
  try {
    const kept = JSON.parse((await Storage.getItem(KEY)) ?? "null") as { at: number; date: string; of: Record<string, string> } | null;
    if (!kept) return;
    at = kept.at;
    use(kept);
  } catch {
    at = 0; // 坏了就重新下载
  }
}
/** 要用汇率时调。旧的先用着，新的到了再换。 */
export async function freshRates(): Promise<void> {
  const now = Date.now();
  if (now - at < FRESH_MS || now - tried < RETRY_MS) return;
  tried = now;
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
