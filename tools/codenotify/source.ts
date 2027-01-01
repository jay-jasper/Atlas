// 等我处理的代码：GitHub 和 GitLab，自建的也行。
import { say } from "atlas-sdk";

export type Why = "review" | "failed" | "mention";
export interface Account {
  id: string;
  kind: "github" | "gitlab";
  /** 自建的地址；官方的空着。 */
  base: string;
  /** 跟着设置存在这个工具自己的加密数据库里。 */
  token: string;
}
export interface Row {
  id: string;
  why: Why;
  title: string;
  place: string;
  link: string;
  at: string;
}
type Json = Record<string, any>;

async function get(account: Account, path: string, query: Record<string, string> = {}): Promise<Json> {
  const own = account.base.trim().replace(/\/+$/, "");
  const hub = account.kind === "github";
  const root = own ? `${own}${hub ? "/api/v3" : "/api/v4"}` : hub ? "https://api.github.com" : "https://gitlab.com/api/v4";
  const asked = Object.entries(query).map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join("&");
  let response: Response;
  try {
    response = await fetch(`${root}${path}${asked && `?${asked}`}`, {
      // GitHub 不收没有名字的请求
      headers: { "User-Agent": "Mozilla/5.0", ...(hub ? { Authorization: `Bearer ${account.token}`, Accept: "application/vnd.github+json" } : { "PRIVATE-TOKEN": account.token }) },
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new Error(say("无法连接", "Couldn’t connect"));
  }
  if (response.ok) return (await response.json()) as Json;
  if (response.status === 401) throw new Error(say("令牌不正确或已过期", "The token is wrong or has expired"));
  if (response.status === 403) throw new Error(say("令牌权限不足，或请求过于频繁", "The token lacks access, or there were too many requests"));
  throw new Error(say(`服务器返回 ${response.status}`, `The server returned ${response.status}`));
}
const rowOf = (account: Account, why: Why, one: Json, title: string, place: string, link: string): Row => ({ id: `${account.id} ${why} ${one.id ?? link}`, why, title, place, link, at: one.updated_at ?? "" });

async function github(account: Account): Promise<Row[]> {
  const since = new Date(Date.now() - 14 * 86_400_000).toISOString().slice(0, 10);
  const asks: [Why, string][] = [
    ["review", "is:open is:pr archived:false review-requested:@me"],
    ["failed", "is:open is:pr archived:false author:@me status:failure"],
    ["mention", `mentions:@me -author:@me archived:false updated:>${since}`],
  ];
  const out: Row[] = [];
  // 一个一个问：GitHub 的搜索一起问容易被挡
  for (const [why, q] of asks) {
    const { items = [] } = await get(account, "/search/issues", { q, sort: "updated", per_page: "50" });
    out.push(...items.map((one: Json) => rowOf(account, why, one, one.title ?? "", `${(one.repository_url ?? "").split("/").slice(-2).join("/")} #${one.number ?? 0}`, one.html_url ?? "")));
  }
  return out;
}
async function gitlab(account: Account): Promise<Row[]> {
  const me = String((await get(account, "/user")).id ?? 0);
  const [asked, todos] = await Promise.all([
    get(account, "/merge_requests", { scope: "all", state: "opened", reviewer_id: me, per_page: "50" }),
    get(account, "/todos", { state: "pending", per_page: "100" }),
  ]);
  const why = (action: string): Why | null => (action === "build_failed" ? "failed" : action === "mentioned" || action === "directly_addressed" ? "mention" : null);
  return [
    ...asked.filter((one: Json) => !one.draft).map((one: Json) => rowOf(account, "review", one, one.title ?? "", one.references?.full ?? "", one.web_url ?? "")),
    ...todos.flatMap((one: Json) => {
      const reason = why(one.action_name);
      return reason ? [rowOf(account, reason, one, one.target?.title ?? one.body ?? "", one.project?.path_with_namespace ?? "", one.target_url ?? "")] : [];
    }),
  ];
}
/** 一个账号读不到，不影响别的，也不当成“没有”。 */
export const readAll = (all: Account[]): Promise<{ id: string; rows?: Row[]; failed?: string }[]> =>
  Promise.all(all.map(async (account) => {
    try {
      return { id: account.id, rows: await (account.kind === "github" ? github : gitlab)(account) };
    } catch (error) {
      return { id: account.id, failed: (error as Error).message };
    }
  }));
