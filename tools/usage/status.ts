// 官方状态页有没有说出故障。只读公开的那一页，不带任何用户信息；窗口开着时才查。
export interface Trouble {
  who: "claude" | "codex";
  /** 1 是变慢，2 是部分用不了，3 是用不了。 */
  level: 1 | 2 | 3;
}
/** 哪家、状态页在哪、只看和编程助手有关的几样。 */
const SITES = {
  claude: { link: "https://status.claude.com/api/v2/summary.json", names: ["Claude Code", "Claude API"] },
  codex: { link: "https://status.openai.com/api/v2/summary.json", names: ["Codex", "CLI"] },
};
const LEVELS: Record<string, 1 | 2 | 3> = { degraded_performance: 1, partial_outage: 2, major_outage: 3 };
/** 最严重的那一级。在维护的不算故障。 */
export function levelIn(page: unknown, who: Trouble["who"]): 0 | 1 | 2 | 3 {
  const all = (page as { components?: unknown } | null)?.components;
  const mine = (Array.isArray(all) ? all : []).filter((one) => typeof one?.name === "string" && SITES[who].names.some((name) => one.name.startsWith(name)));
  return Math.max(0, ...mine.map((one) => LEVELS[one.status] ?? 0)) as 0 | 1 | 2 | 3;
}
/** 连不上的不说，不能当成有故障。 */
export async function troubles(who: Trouble["who"][]): Promise<Trouble[]> {
  const all = await Promise.all(who.map(async (one): Promise<Trouble[]> => {
    try {
      const response = await fetch(SITES[one].link, { signal: AbortSignal.timeout(10_000) });
      const level = response.ok ? levelIn(await response.json(), one) : 0;
      return level ? [{ who: one, level }] : [];
    } catch {
      return [];
    }
  }));
  return all.flat();
}
