// 找文件时的条件：`*.pdf 上周 >10MB`。认得出的拿走，剩下的是名字。最前面写 `内容:` 的，找的是文件里面的字。
import { platform } from "nsh";

/** 能不能按文件里面的字找。靠系统的索引，Windows 上没有做，界面上就不提。 */
export const LOOKS_INSIDE = platform.os === "macos";
/** `内容:合同`、`content:contract`：要找的是冒号后面的。不是这样写的是 `null`。 */
export const withinOf = (text: string): string | null => (LOOKS_INSIDE ? (/^\s*(?:内容|content)\s*[:：](.*)$/is.exec(text)?.[1]?.trim() ?? null) : null);

export interface Only {
  ends: string[];
  over?: number;
  under?: number;
  /** 1970 年以来的秒数。 */
  since?: number;
  until?: number;
  /** 只要文件夹。 */
  folders: boolean;
}
const UNITS: Record<string, number> = { b: 1, k: 1e3, kb: 1e3, m: 1e6, mb: 1e6, g: 1e9, gb: 1e9, t: 1e12, tb: 1e12 };
const DAYS: Record<string, "today" | "yesterday" | "week" | "lastWeek" | "month" | "lastMonth" | "year"> = {
  今天: "today", 昨天: "yesterday", 本周: "week", 这周: "week", 上周: "lastWeek", 本月: "month", 这个月: "month", 上个月: "lastMonth", 上月: "lastMonth", 今年: "year",
  today: "today", yesterday: "yesterday", "this week": "week", "last week": "lastWeek", "this month": "month", "last month": "lastMonth", "this year": "year",
};

/** 从哪一刻到哪一刻，按这台电脑的日历；一周从周一开始。 */
function span(which: (typeof DAYS)[string], now: Date): { since: number; until?: number } {
  const [y, m, d] = [now.getFullYear(), now.getMonth(), now.getDate()];
  const at = (...date: [number, number, number]) => new Date(...date).getTime() / 1000;
  const monday = d - ((now.getDay() + 6) % 7);
  switch (which) {
    case "today": return { since: at(y, m, d) };
    case "yesterday": return { since: at(y, m, d - 1), until: at(y, m, d) };
    case "week": return { since: at(y, m, monday) };
    case "lastWeek": return { since: at(y, m, monday - 7), until: at(y, m, monday) };
    case "month": return { since: at(y, m, 1) };
    case "lastMonth": return { since: at(y, m - 1, 1), until: at(y, m, 1) };
    case "year": return { since: at(y, 0, 1) };
  }
}

export function readOnly(text: string, now = new Date()): { name: string; only: Only; any: boolean } {
  const only: Only = { ends: [], folders: false };
  let rest = ` ${text} `;
  const take = (pattern: RegExp, use: (found: string[]) => void) => {
    rest = rest.replace(pattern, (...found: unknown[]) => {
      use(found.map(String));
      return " ";
    });
  };
  // `*.pdf`、`*.{png,jpg}`；只写 `.pdf` 也算
  take(/(?<=\s)\*?\.\{([\p{L}\d, ]+)\}(?=\s)/gu, ([, all]) => only.ends.push(...all!.split(",").map((end) => end.trim()).filter(Boolean)));
  take(/(?<=\s)\*?\.([\p{L}\d]{1,10})(?=\s)/gu, ([, end]) => only.ends.push(end!));
  take(/(?<=\s)(>=?|<=?|大于|超过|小于|不到|over|under)\s*(\d+(?:\.\d+)?)\s*([kmgt]?b|[kmgt])(?=\s)/giu, ([, sign, n, unit]) => {
    const size = Number(n) * UNITS[unit!.toLowerCase()]!;
    if (/^(>|大于|超过|over)/i.test(sign!)) only.over = size;
    else only.under = size;
  });
  take(/(?<=\s)(?:最近|过去|last|past)\s*(\d{1,3})\s*(?:天|days?)(?=\s)/giu, ([, n]) => (only.since = new Date(now.getFullYear(), now.getMonth(), now.getDate() - Number(n) + 1).getTime() / 1000));
  take(new RegExp(`(?<=\\s)(${Object.keys(DAYS).join("|")})(?=\\s)`, "giu"), ([, word]) => Object.assign(only, span(DAYS[word!.toLowerCase()]!, now)));
  const any = only.ends.length > 0 || [only.over, only.under, only.since, only.until].some((one) => one !== undefined);
  // 光写了“上周”“今天”，多半是文件名里的字
  return any && (only.ends.length || only.over || only.under || rest.trim()) ? { name: rest.trim().replace(/\s+/g, " "), only, any } : { name: text.trim(), only: { ends: [], folders: false }, any: false };
}
