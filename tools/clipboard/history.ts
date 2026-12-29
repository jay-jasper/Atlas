// 记录存在数据库里。这里管存、找、删，不管界面。
import { clipboard, type Copied, db, say, setting, sync, type SyncChange, type SyncItem, type Value } from "atlas-sdk";
import { signal } from "nsh";

export type Kind = "text" | "link" | "color" | "image" | "file";
export const KINDS: Kind[] = ["text", "link", "color", "image", "file"];

/** 能只看哪些。 */
export type Filter = Kind | "all" | "pinned";
export const FILTERS: Filter[] = ["all", "pinned", ...KINDS];

export interface Item {
  id: string;
  kind: Kind;
  /** 开头的一段。 */
  text: string;
  /** 用户起的名字。 */
  name: string;
  /** 从哪个应用复制的。 */
  source: string;
  sourceName: string;
  /** 图片里认出来的字，还没认过是空的。 */
  ocr: string | null;
  at: number;
  pinned: number;
  size: number;
  width: number | null;
  height: number | null;
}

const DAY = 86_400_000;
/** 每条最多拿多少字来搜。 */
const SEARCHED = 20_000;
const STORED = 1_000_000;

const COLOR = /^(#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|(rgb|hsl)a?\([\d\s.,%/deg]+\))$/i;
const LINK = /^((https?|ftp):\/\/[^\s/]\S*|mailto:\S+)$/i;
export function kindOf({ kind, text }: Pick<Copied, "kind" | "text">): Kind {
  if (kind !== "text") return kind;
  const one = (text ?? "").trim();
  return COLOR.test(one) ? "color" : LINK.test(one) ? "link" : "text";
}

/** 搜索用的文字：名字、来源、内容。 */
export const searchable = (name: string, source: string, text: string) => `${name}\n${source}\n${text.slice(0, SEARCHED)}`.toLowerCase();

/** 数据变了就加一，正开着的列表会重新读。 */
const changed = signal(0);
export const version = () => changed();
const touch = () => changed.update((n) => n + 1);

const COLUMNS = 'id, kind, substr(text, 1, 300) AS text, name, source, ocr, source_name AS "sourceName", at, pinned, size, width, height';

/** 表建好以后才能查。 */
let made: Promise<unknown> | undefined;
/** 打不开时下次再试，例如用户刚才没让读钥匙串。 */
export const prepare = () =>
  (made ??= make().catch((error: unknown) => {
    made = undefined;
    throw error;
  }));

const make = () =>
  db.run([
    {
      sql: `CREATE TABLE IF NOT EXISTS items (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL, text TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', source TEXT NOT NULL, source_name TEXT NOT NULL,
        at INTEGER NOT NULL, pinned INTEGER NOT NULL DEFAULT 0, size INTEGER NOT NULL, width INTEGER, height INTEGER, ocr TEXT,
        search TEXT NOT NULL, pinyin TEXT NOT NULL)`,
    },
    { sql: "CREATE INDEX IF NOT EXISTS items_order ON items (pinned DESC, at DESC)" },
  ]);

/** 上次没来得及记进列表的内容，没人看得到，删掉。 */
export async function tidy(): Promise<void> {
  const items = await db.query<{ id: string }>("SELECT id FROM items");
  await clipboard.keepOnly(items.map((item) => item.id));
}

export async function add(copied: Copied, now = Date.now()): Promise<void> {
  const text = (copied.text ?? "").slice(0, STORED);
  const search = searchable("", copied.sourceName, text);
  await db.query(
    `INSERT INTO items (id, kind, text, source, source_name, at, size, width, height, search, pinyin)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, pinyin(?10))
     ON CONFLICT (id) DO UPDATE SET source = excluded.source, source_name = excluded.source_name, at = excluded.at, size = excluded.size,
       search = lower(name) || excluded.search || lower(coalesce(ocr, '')), pinyin = pinyin(lower(name) || excluded.search || lower(coalesce(ocr, '')))`,
    [copied.id, kindOf(copied), text, copied.source, copied.sourceName, now, copied.size, copied.width, copied.height, search],
  );
  await share([copied.id], now);
  await trim(now);
  touch();
}

interface Shared {
  kind: Kind;
  text: string;
  name: string;
  source: string;
  sourceName: string;
  pinned: number;
  size: number;
  width: number | null;
  height: number | null;
}
const LARGEST = 10 * 1_048_576;
/** 能同步的：文字，和 10 MB 以内的图片。文件只记了路径，到别的电脑上没用。 */
const SHARED = `kind != 'file' AND size <= ${LARGEST}`;
const toShare = async (where: string, params: Value[]): Promise<SyncItem[]> =>
  (await db.query<Shared & { id: string; at: number }>(
    `SELECT id, kind, text, name, source, source_name AS "sourceName", at, pinned, size, width, height FROM items WHERE ${SHARED} AND ${where}`, params,
  )).map(({ id, at, ...value }) => ({ key: id, value, made: at, clip: true }));

/** 告诉别的电脑这几条变了。`made` 是刚复制的时间。 */
async function share(ids: string[], made?: number): Promise<void> {
  const items = await toShare("id IN (SELECT value FROM json_each(?))", [JSON.stringify(ids)]);
  if (items.length) await sync.put(items.map((item) => (made === undefined ? item : { ...item, made })));
}

/** 过了本机的保留时间，不拿过来。 */
const tooOld = (made: number, now: number) => {
  const days = Number(setting("keep") ?? 90);
  return days > 0 && made < now - days * DAY;
};

/** 收下别的电脑的改动。 */
export async function receive(changes: SyncChange[], now = Date.now()): Promise<void> {
  const gone = changes.filter((c) => c.deleted).map((c) => c.key);
  await drop(gone);
  const wanted = changes.filter((c) => !c.deleted && ((c.value as Shared).pinned || !tooOld(c.made, now)));
  await db.run(wanted.map(({ key, value, made }) => {
    const v = value as Shared;
    const search = searchable(v.name, v.sourceName, v.kind === "image" ? "" : v.text);
    return {
      sql: `INSERT INTO items (id, kind, text, name, source, source_name, at, pinned, size, width, height, search, pinyin)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, pinyin(?12))
            ON CONFLICT (id) DO UPDATE SET name = ?4, at = max(at, ?7), pinned = ?8, search = ?12 || lower(coalesce(ocr, '')), pinyin = pinyin(?12 || lower(coalesce(ocr, '')))`,
      params: [key, v.kind, v.text, v.name, v.source, v.sourceName, made, v.pinned, v.size, v.width, v.height, search],
    };
  }));
  await trim(now);
  touch();
}

export const follow = () => sync.follow({ deletes: true, all: () => toShare("true", []), apply: receive });

/** 列表的查询。每个词都要在，原文、全拼、首字母哪个对上都算。`byTime` 是置顶的不排在前面。 */
export function finding(text: string, kind: Filter, byTime = false, source?: string): { sql: string; params: Value[] } {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const where = words.map((_, i) => `(instr(search, ?${i + 1}) OR instr(pinyin, ?${i + 1}))`);
  const one = kind !== "all" && kind !== "pinned";
  if (kind === "pinned") where.push("pinned = 1");
  const params: Value[] = one ? [...words, kind] : [...words];
  if (one) where.push(`kind = ?${params.length}`);
  if (source !== undefined) where.push(`source = ?${params.push(source)}`);
  return {
    sql: `SELECT ${COLUMNS} FROM items ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY ${byTime ? "" : "pinned DESC, "}at DESC LIMIT 500`,
    params,
  };
}

export async function find(text: string, kind: Filter, byTime = false, source?: string): Promise<Item[]> {
  await prepare();
  const { sql, params } = finding(text, kind, byTime, source);
  return db.query<Item>(sql, params);
}

export interface Totals {
  kinds: Partial<Record<Filter, number>>;
  sources: { source: string; name: string; n: number }[];
  size: number;
  /** 每类占多大。 */
  sizes: Partial<Record<Kind, number>>;
}
/** 每类有几条，最常从哪些应用复制，一共占多大。 */
export async function totals(): Promise<Totals> {
  await prepare();
  const [kinds, sources] = await Promise.all([
    db.query<{ kind: Kind; n: number; pinned: number; size: number }>("SELECT kind, count(*) AS n, sum(pinned) AS pinned, sum(size) AS size FROM items GROUP BY kind"),
    db.query<{ source: string; name: string; n: number }>("SELECT source, max(source_name) AS name, count(*) AS n FROM items GROUP BY source ORDER BY n DESC LIMIT 8"),
  ]);
  const sum = (key: "n" | "pinned" | "size") => kinds.reduce((all, one) => all + one[key], 0);
  return { kinds: { ...Object.fromEntries(kinds.map((one) => [one.kind, one.n])), all: sum("n"), pinned: sum("pinned") }, sources, size: sum("size"), sizes: Object.fromEntries(kinds.map((one) => [one.kind, one.size])) };
}

/** 最近复制的几条，不管置顶。 */
export const recent = (count: number) => db.query<Item>(`SELECT ${COLUMNS} FROM items ORDER BY at DESC LIMIT ?`, [count]);
export async function pinnedCount(): Promise<number> {
  await prepare();
  return (await db.query<{ n: number }>("SELECT count(*) AS n FROM items WHERE pinned = 1"))[0]?.n ?? 0;
}
export const byId = async (id: string) => (await db.query<Item>(`SELECT ${COLUMNS} FROM items WHERE id = ?`, [id]))[0];

/** 一条的全部文字；图片是认出来的字。 */
export const fullText = async (id: string) =>
  (await db.query<{ text: string }>("SELECT CASE kind WHEN 'image' THEN coalesce(ocr, '') ELSE text END AS text FROM items WHERE id = ?", [id]))[0]?.text ?? "";

/** 认一张还没认过的图片。返回 `none` 没有要认的，`busy` 有人在用电脑。 */
export async function recognizeOne(): Promise<"none" | "busy" | "done"> {
  const [image] = await db.query<{ id: string; name: string; source: string }>(
    'SELECT id, name, source_name AS source FROM items WHERE kind = \'image\' AND ocr IS NULL ORDER BY at DESC LIMIT 1',
  );
  if (!image) return "none";
  const found = await clipboard.recognize(image.id).catch((error: unknown) => {
    // 这张认不了，记成空的，免得一直重试
    console.warn(String(error));
    return { text: "", codes: [] };
  });
  if (!found) return "busy";
  const text = [found.text, ...found.codes].filter(Boolean).join("\n");
  await db.query("UPDATE items SET ocr = ?2, search = ?3, pinyin = pinyin(?3) WHERE id = ?1", [image.id, text, searchable(image.name, image.source, text)]);
  if (text) touch();
  return "done";
}

/** 用户亲手删的，别的电脑也删。 */
export async function remove(ids: string[]): Promise<void> {
  if (!ids.length) return;
  await sync.put(ids.map((key) => ({ key, deleted: true })));
  await drop(ids);
}

async function drop(ids: string[]): Promise<void> {
  if (!ids.length) return;
  await db.query("DELETE FROM items WHERE id IN (SELECT value FROM json_each(?))", [JSON.stringify(ids)]);
  await clipboard.forget(ids);
  touch();
}

/** 删掉最近 `minutes` 分钟的；`null` 是全部。返回删了几条。 */
export async function clear(minutes: number | null, now = Date.now()): Promise<number> {
  const since = minutes === null ? 0 : now - minutes * 60_000;
  const old = await db.query<{ id: string }>("SELECT id FROM items WHERE at >= ?", [since]);
  await remove(old.map((x) => x.id));
  return old.length;
}

/** 过期的和放不下的，从最旧的删起。置顶的不删。 */
export async function trim(now = Date.now()): Promise<void> {
  const days = Number(setting("keep") ?? 90);
  const limit = Math.max(1, Number(setting("limit")) || 1024) * 1_048_576;
  const old = await db.query<{ id: string }>(
    `SELECT id FROM (SELECT id, at, pinned, sum(size) OVER (ORDER BY pinned DESC, at DESC, id) AS total FROM items)
     WHERE pinned = 0 AND (at < ?1 OR total > ?2)`,
    [days ? now - days * DAY : 0, limit],
  );
  const ids = old.map((x) => x.id);
  if (!ids.length) return;
  await sync.forget(ids);
  await drop(ids);
}

export async function pin(id: string, on: boolean): Promise<void> {
  await db.query("UPDATE items SET pinned = ? WHERE id = ?", [on, id]);
  await share([id]);
  touch();
}

export async function rename(item: Item, name: string): Promise<void> {
  const search = searchable(name, item.sourceName, await fullText(item.id));
  await db.query("UPDATE items SET name = ?2, search = ?3, pinyin = pinyin(?3) WHERE id = ?1", [item.id, name.trim(), search]);
  await share([item.id]);
  touch();
}

/** 刚用过，移到最前面。几条一起用的，原来的先后不变。 */
export async function used(ids: string[]): Promise<void> {
  const now = Date.now();
  await db.run(ids.map((id, i) => ({ sql: "UPDATE items SET at = ? WHERE id = ?", params: [now + i, id] })));
  touch();
}

/** 今天、昨天，再往前写日期。 */
export function dayOf(at: number, now = Date.now()): string {
  const [then, today] = [new Date(at), new Date(now)];
  const days = Math.round((new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime() - new Date(then.getFullYear(), then.getMonth(), then.getDate()).getTime()) / DAY);
  if (days <= 0) return say("今天", "Today");
  if (days === 1) return say("昨天", "Yesterday");
  const date = say(`${then.getMonth() + 1} 月 ${then.getDate()} 日`, then.toDateString().slice(4, 10));
  return then.getFullYear() === today.getFullYear() ? date : say(`${then.getFullYear()} 年 ${date}`, `${date}, ${then.getFullYear()}`);
}

const two = (n: number) => String(n).padStart(2, "0");
/** 什么时候复制的。 */
export function ago(at: number, now = Date.now()): string {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return say("刚刚", "Just now");
  if (minutes < 60) return say(`${minutes} 分钟前`, `${minutes} min ago`);
  const [then, today] = [new Date(at), new Date(now)];
  const time = `${two(then.getHours())}:${two(then.getMinutes())}`;
  const midnight = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  if (at >= midnight) return say(`今天 ${time}`, `Today ${time}`);
  if (at >= midnight - DAY) return say(`昨天 ${time}`, `Yesterday ${time}`);
  const date = say(`${then.getMonth() + 1} 月 ${then.getDate()} 日`, then.toDateString().slice(4, 10));
  return then.getFullYear() === today.getFullYear() ? `${date} ${time}` : say(`${then.getFullYear()} 年 ${date}`, `${date}, ${then.getFullYear()}`);
}

export const bytes = (n: number) => (n < 1000 ? `${n} B` : n < 1e6 ? `${(n / 1000).toFixed(0)} KB` : `${(n / 1e6).toFixed(1)} MB`);
