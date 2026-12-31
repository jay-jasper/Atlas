// 读记录、存下来、算总数。每条回答的数放在自己的数据库里，不占引擎的内存；读到哪了和读到的数一起存，中间断了也不会重数。
import { AtlasError, db, files, type Step } from "atlas-sdk";
import { saved } from "../shared/saved";
import { CLAUDE, claudeLines, CODEX, type CodexLimits, codexLines, cost, dayOf, type Line, names, type Place, type Price } from "./logs";

const DAY = 86_400_000;
/** 只留这么多天，界面最多看 90 天。 */
const DAYS = 92;
const ROOTS = [["~/.claude/projects", true], ["~/.config/claude/projects", true], ["~/.codex/sessions", false], ["~/.codex/archived_sessions", false]] as const;
/** 一次最多拿几行，多了引擎的内存装不下。 */
const ROWS = 2000;
/** 同时读几个文件。 */
const AT_ONCE = 4;
/** 超过这么多才写进度。 */
const LONG = 50_000_000;
const PRICES = "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json";

export interface Row {
  day: string;
  model: string;
  /** 没走缓存的输入、写缓存、读缓存、输出。 */
  fresh: number;
  write: number;
  read: number;
  out: number;
  /** 美元。没有就是不知道这个模型的价格。 */
  cost?: number;
}
export interface Counted {
  rows: Row[];
  /** 价格表有没有拿到。 */
  priced: boolean;
  /** Codex 自己记的订阅额度。 */
  limits: CodexLimits | null;
  /** 一处都不让读。 */
  denied: boolean;
}

export const TABLES: Step[] = [
  { sql: "CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY, at INTEGER NOT NULL, model TEXT NOT NULL, total INTEGER NOT NULL) WITHOUT ROWID" },
  { sql: "CREATE TABLE IF NOT EXISTS used (id TEXT PRIMARY KEY, day TEXT NOT NULL, model TEXT NOT NULL, fresh INTEGER NOT NULL, write INTEGER NOT NULL, long INTEGER NOT NULL, read INTEGER NOT NULL, out INTEGER NOT NULL) WITHOUT ROWID" },
  { sql: "CREATE TABLE IF NOT EXISTS prices (model TEXT PRIMARY KEY, price TEXT NOT NULL) WITHOUT ROWID" },
];
const INSERT = `INSERT INTO used SELECT ${[0, 1, 2, 3, 4, 5, 6, 7].map((n) => `json_extract(value, '$[${n}]')`).join(", ")} FROM json_each(?) WHERE true ON CONFLICT (id) DO UPDATE SET `;
/** 同一条回答写了好几次的，留最后的数。 */
export const KEEP_LAST = `${INSERT}day = excluded.day, model = excluded.model, fresh = excluded.fresh, write = excluded.write, long = excluded.long, read = excluded.read, out = excluded.out WHERE excluded.out > used.out`;
export const ADD = `${INSERT}fresh = fresh + excluded.fresh, write = write + excluded.write, long = long + excluded.long, read = read + excluded.read, out = out + excluded.out`;
export const PLACE = "INSERT OR REPLACE INTO files (path, at, model, total) VALUES (?, ?, ?, ?)";
export const SUMS = "SELECT day, model, sum(fresh) AS fresh, sum(write) AS write, sum(long) AS long, sum(read) AS read, sum(out) AS out FROM used GROUP BY day, model ORDER BY day";
export const SET_PRICES = `INSERT OR REPLACE INTO prices SELECT key, json_object('input', json_extract(value, '$.input_cost_per_token'), 'output', json_extract(value, '$.output_cost_per_token'), 'read', json_extract(value, '$.cache_read_input_token_cost'), 'write', json_extract(value, '$.cache_creation_input_token_cost'), 'long', json_extract(value, '$.cache_creation_input_token_cost_above_1hr'))
  FROM json_each(?) WHERE type = 'object' AND json_type(value, '$.input_cost_per_token') IN ('integer', 'real') AND json_type(value, '$.output_cost_per_token') IN ('integer', 'real')`;

const codex = saved<CodexLimits | null>("codexLimits", null);
const pricedAt = saved<number>("pricedAt", 0);
let ready: Promise<unknown> | undefined;
/** 上次从什么时候开始看的：这以前没变过的文件不用再列。 */
let since = 0;
let sums: (Omit<Row, "cost"> & { long: number })[] | null = null;
/** 用户不让读的，不一遍遍地问；手动刷新时再试。 */
const refused = new Set<string>();

interface Found { path: string; size: number; claude: boolean }
async function changedFiles(): Promise<Found[]> {
  const all = await Promise.all(ROOTS.filter(([root]) => !refused.has(root)).map(async ([root, claude]) => {
    try {
      return (await files.list(root, { deep: true, hidden: true, types: ["jsonl"], since: since || Date.now() - DAYS * DAY })).map((one) => ({ path: one.path, size: one.size, claude }));
    } catch (error) {
      if (!(error instanceof AtlasError) || (error.code !== "gone" && error.code !== "denied")) throw error;
      if (error.code === "denied") refused.add(root);
      return [];
    }
  }));
  return all.flat();
}
async function readOne({ path, claude }: Found, from: Place & { at: number }, moved: (bytes: number) => void): Promise<void> {
  const place = { model: from.model, total: from.total };
  const { pick, has } = claude ? CLAUDE : CODEX;
  for (let at = from.at; ; ) {
    const { rows, next, more } = await files.lines(path, pick, at, { has, most: ROWS });
    let lines: Line[];
    if (claude) lines = claudeLines(rows, `${path} ${at}`);
    else {
      const got = codexLines(rows, place);
      lines = got.lines;
      if (got.limits && got.limits.at > (codex()?.at ?? "")) await codex.set(got.limits);
    }
    if (next !== at) await db.run([...(lines.length ? [{ sql: claude ? KEEP_LAST : ADD, params: [JSON.stringify(lines)] }] : []), { sql: PLACE, params: [path, next, place.model, place.total] }]);
    moved(next - at);
    at = next;
    if (!more) return;
  }
}
async function scan(progress: (at: number) => void): Promise<void> {
  const start = Date.now();
  const found = await changedFiles();
  const known = new Map((await db.query<{ path: string; at: number; model: string; total: number }>("SELECT * FROM files WHERE path IN (SELECT value FROM json_each(?))", [JSON.stringify(found.map((one) => one.path))])).map((row) => [row.path, row]));
  const todo = found.map((one) => ({ one, from: known.get(one.path) ?? { at: 0, model: "", total: 0 } })).filter(({ one, from }) => one.size > from.at).sort((a, b) => b.one.size - a.one.size);
  const all = todo.reduce((n, { one, from }) => n + one.size - from.at, 0);
  let done = 0;
  let said = Date.now();
  const moved = (bytes: number) => {
    done += bytes;
    if (all < LONG || Date.now() - said < 400) return;
    said = Date.now();
    progress(Math.min(1, done / all));
  };
  const next = todo[Symbol.iterator]();
  // 读到一半删掉了的不算没读成
  const work = async () => { for (const { one, from } of next) await readOne(one, from, moved).catch((error: unknown) => { if (!(error instanceof AtlasError) || error.code !== "gone") throw error; }); };
  // 有一个没读成，也等别的读完再说：不然下一遍会和它们撞上，数两次
  const ended = await Promise.allSettled(Array.from({ length: Math.min(AT_ONCE, todo.length) }, work));
  for (const one of ended) if (one.status === "rejected") throw one.reason;
  if (todo.length || !sums) {
    await db.query("DELETE FROM used WHERE day < ?", [dayOf(new Date(Date.now() - DAYS * DAY))]);
    sums = await db.query(SUMS);
  }
  since = start - 10 * 60_000; // 文件的时间可能比真的写进去早一点
}
/** 公开的价格表，一天下一次。没下到就接着用旧的。 */
async function fetchPrices(): Promise<void> {
  await pricedAt.ready;
  if (Date.now() - pricedAt() < DAY) return;
  try {
    const response = await fetch(PRICES, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) return;
    // 不在脚本里解：两兆多的 JSON，交给数据库挑出要的五个数
    await db.run([{ sql: "DELETE FROM prices" }, { sql: SET_PRICES, params: [await response.text()] }]);
    await pricedAt.set(Date.now());
  } catch (error) {
    console.warn(String(error));
  }
}

/** 读一遍新加的，返回现在的总数。`again` 是用户自己点的刷新。 */
export async function count(progress: (at: number) => void, again = false): Promise<Counted> {
  ready ??= db.run(TABLES);
  await ready.catch((error: unknown) => { ready = undefined; throw error; });
  await codex.ready;
  if (again) refused.clear();
  await Promise.all([scan(progress), fetchPrices()]);
  const wanted = [...new Set(sums!.flatMap((row) => names(row.model)))];
  const table = new Map((await db.query<{ model: string; price: string }>("SELECT model, price FROM prices WHERE model IN (SELECT value FROM json_each(?))", [JSON.stringify(wanted)])).map((row) => [row.model, JSON.parse(row.price) as Price]));
  return {
    rows: sums!.map(({ long, ...row }) => {
      const dollars = cost(row.model, { ...row, long }, table);
      return { ...row, write: row.write + long, ...(dollars !== undefined && { cost: dollars }) };
    }),
    priced: pricedAt() > 0,
    limits: codex(),
    denied: refused.size === ROOTS.length,
  };
}
