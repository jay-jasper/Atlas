// 记录存在数据库里。这里管存、找、删，不管界面。
import { clipboard, type Copied, db, say, setting, sync, type SyncChange, type SyncItem, type Value } from "atlas-sdk";
import { signal } from "nsh";
import { isSecret } from "./secret";

export type Kind = "text" | "link" | "color" | "image" | "file";
export const KINDS: Kind[] = ["text", "link", "color", "image", "file"];

/** 能只看哪些。 */
export type Filter = Kind | "all" | "pinned";
export const FILTERS: Filter[] = ["all", "pinned", ...KINDS];

/** 什么时候复制的。 */
export type When = "today" | "week" | "month" | "older";
export const WHENS: When[] = ["today", "week", "month", "older"];
/** 列表现在只看哪些。几样一起选就都要满足。 */
export interface Scope {
  kind: Filter;
  source?: string;
  /** 哪个分组。 */
  group?: string;
  when?: When;
}

/** 现在筛了哪几样。 */
export const narrowed = ({ kind, group, source, when }: Scope) => [kind === "all" ? undefined : kind, group, source, when].filter((one) => one !== undefined);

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
  /** 在哪个分组里，没有是空的。 */
  group: string;
  size: number;
  width: number | null;
  height: number | null;
}

const DAY = 86_400_000;
/** 自动清理不碰的：用户置顶、放进分组、起过名字的。所有会自己删东西的地方都用这一句。 */
const KEPT = "(pinned = 1 OR group_id != '' OR name != '')";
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

const COLUMNS = 'id, kind, substr(text, 1, 300) AS text, name, source, ocr, source_name AS "sourceName", at, pinned, group_id AS "group", size, width, height';

/** 表建好以后才能查。 */
let made: Promise<unknown> | undefined;
/** 打不开时下次再试，例如用户刚才没让读钥匙串。 */
export const prepare = () =>
  (made ??= make().catch((error: unknown) => {
    made = undefined;
    throw error;
  }));

async function make(): Promise<void> {
  await db.run([
    {
      sql: `CREATE TABLE IF NOT EXISTS items (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL, text TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', source TEXT NOT NULL, source_name TEXT NOT NULL,
        at INTEGER NOT NULL, pinned INTEGER NOT NULL DEFAULT 0, size INTEGER NOT NULL, width INTEGER, height INTEGER, ocr TEXT,
        search TEXT NOT NULL, pinyin TEXT NOT NULL, group_id TEXT NOT NULL DEFAULT '', rank INTEGER NOT NULL DEFAULT 0)`,
    },
    { sql: "CREATE INDEX IF NOT EXISTS items_order ON items (pinned DESC, at DESC)" },
    { sql: "CREATE TABLE IF NOT EXISTS item_groups (id TEXT PRIMARY KEY, name TEXT NOT NULL, at INTEGER NOT NULL)" },
  ]);
  // 有分组以前建的表
  const columns = await db.query<{ name: string }>("PRAGMA table_info(items)");
  if (!columns.some((one) => one.name === "group_id")) {
    await db.run([{ sql: "ALTER TABLE items ADD COLUMN group_id TEXT NOT NULL DEFAULT ''" }, { sql: "ALTER TABLE items ADD COLUMN rank INTEGER NOT NULL DEFAULT 0" }]);
  }
  // 刚删的先放这里，撤销时搬回去。平时是空的
  await db.run([{ sql: "CREATE TABLE IF NOT EXISTS gone AS SELECT * FROM items WHERE 0" }]);
}

/** 上次没来得及记进列表的内容，没人看得到，删掉。 */
export async function tidy(): Promise<void> {
  const items = await db.query<{ id: string }>("SELECT id FROM items");
  await clipboard.keepOnly(items.map((item) => item.id));
}

/** 新复制了一份。用户说像密钥的不记，就连 Atlas 存着的内容也删掉；以前就记着的那条不动。 */
export async function record(copied: Copied): Promise<void> {
  if (setting("secrets") !== "skip" || copied.kind !== "text" || !isSecret((copied.text ?? "").slice(0, SEARCHED))) return add(copied);
  if (!(await byId(copied.id))) await clipboard.forget([copied.id]);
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
  /** 有分组以前的电脑不带这两样。 */
  group?: string;
  rank?: number;
  size: number;
  width: number | null;
  height: number | null;
}
/** 分组也一起同步，编号前面加这个，不会和内容的编号混。 */
const GROUP = "group:";
const LARGEST = 10 * 1_048_576;
/** 能同步的：文字，和 10 MB 以内的图片。文件只记了路径，到别的电脑上没用。 */
const SHARED = `kind != 'file' AND size <= ${LARGEST}`;
const toShare = async (where: string, params: Value[]): Promise<SyncItem[]> =>
  (await db.query<Shared & { id: string; at: number }>(
    `SELECT id, kind, text, name, source, source_name AS "sourceName", at, pinned, group_id AS "group", rank, size, width, height FROM items WHERE ${SHARED} AND ${where}`, params,
  )).map(({ id, at, ...value }) => ({ key: id, value, made: at, clip: true }));

/** 告诉别的电脑这几条变了。`made` 是刚复制的时间。 */
async function share(ids: string[], made?: number): Promise<void> {
  const items = await toShare("id IN (SELECT value FROM json_each(?))", [JSON.stringify(ids)]);
  if (items.length) await sync.put(items.map((item) => (made === undefined ? item : { ...item, made })));
}

/** 和 `KEPT` 一样，看的是一条，不是数据库。 */
export const lasting = (item: { pinned: number; group?: string; name: string }) => Boolean(item.pinned || item.group || item.name);
/** 它为什么一直留着，或者留到哪天；没设期限是空的。 */
export function stays(item: Item): string {
  if (item.pinned) return say("一直留着，因为置顶了", "Always, because it’s pinned");
  if (item.group) return say("一直留着，因为在分组里", "Always, because it’s in a group");
  if (item.name) return say("一直留着，因为起了名字", "Always, because it has a name");
  const days = Number(setting("keep") ?? 90);
  return days ? dateOf(item.at + days * DAY) : "";
}

/** 过了本机的保留时间，不拿过来。 */
const tooOld = (made: number, now: number) => {
  const days = Number(setting("keep") ?? 90);
  return days > 0 && made < now - days * DAY;
};

/** 收下别的电脑的改动。 */
export async function receive(changes: SyncChange[], now = Date.now()): Promise<void> {
  const ofGroups = changes.filter((c) => c.key.startsWith(GROUP));
  const ofItems = changes.filter((c) => !c.key.startsWith(GROUP));
  await db.run(ofGroups.flatMap(({ key, value, deleted, made }) => {
    const id = key.slice(GROUP.length);
    return deleted ? ungroup(id) : [{ sql: "INSERT INTO item_groups (id, name, at) VALUES (?1, ?2, ?3) ON CONFLICT (id) DO UPDATE SET name = ?2", params: [id, (value as { name: string }).name, made] }];
  }));
  await drop(ofItems.filter((c) => c.deleted).map((c) => c.key));
  const wanted = ofItems.filter((c) => !c.deleted && (lasting(c.value as Shared) || !tooOld(c.made, now)));
  await db.run(wanted.map(({ key, value, made }) => {
    const v = value as Shared;
    const search = searchable(v.name, v.sourceName, v.kind === "image" ? "" : v.text);
    return {
      sql: `INSERT INTO items (id, kind, text, name, source, source_name, at, pinned, size, width, height, search, pinyin, group_id, rank)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, pinyin(?12), ?13, ?14)
            ON CONFLICT (id) DO UPDATE SET name = ?4, at = max(at, ?7), pinned = ?8, group_id = ?13, rank = ?14, search = ?12 || lower(coalesce(ocr, '')), pinyin = pinyin(?12 || lower(coalesce(ocr, '')))`,
      params: [key, v.kind, v.text, v.name, v.source, v.sourceName, made, v.pinned, v.size, v.width, v.height, search, v.group ?? "", v.rank ?? 0],
    };
  }));
  await trim(now);
  touch();
}

export const follow = () => sync.follow({ deletes: true, all: async () => [...(await groups()).map(shareGroup), ...(await toShare("true", []))], apply: receive });

/** 一次读这么多，滚到底再读下一批。 */
export const PAGE = 500;
/** 列表的查询。每个词都要在，原文、全拼、首字母哪个对上都算。`byTime` 是置顶的不排在前面；只看置顶时总是照用户排的顺序。 */
export function finding(text: string, kind: Filter, byTime = false, more: Omit<Scope, "kind"> & { limit?: number } = {}, now = Date.now()): { sql: string; count: string; params: Value[] } {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const where = words.map((_, i) => `(instr(search, ?${i + 1}) OR instr(pinyin, ?${i + 1}))`);
  const params: Value[] = [...words];
  const need = (sql: string, value: Value) => void where.push(`${sql} ?${params.push(value)}`);
  if (kind === "pinned") where.push("pinned = 1");
  else if (kind !== "all") need("kind =", kind);
  if (more.source !== undefined) need("source =", more.source);
  if (more.group !== undefined) need("group_id =", more.group);
  if (more.when) {
    const days = { today: 0, week: 6, month: 29, older: 29 }[more.when];
    const today = new Date(now);
    need(more.when === "older" ? "at <" : "at >=", new Date(today.getFullYear(), today.getMonth(), today.getDate() - days).getTime());
  }
  const from = `FROM items${where.length ? ` WHERE ${where.join(" AND ")}` : ""}`;
  return {
    sql: `SELECT ${COLUMNS} ${from} ORDER BY ${byTime && kind !== "pinned" ? "" : "pinned DESC, rank, "}at DESC LIMIT ${more.limit ?? PAGE}`,
    count: `SELECT count(*) AS n ${from}`,
    params,
  };
}

export interface Found {
  items: Item[];
  /** 一共有几条，可能还没都读出来。 */
  total: number;
}
export async function find(text: string, { kind, ...more }: Scope, byTime = false, limit = PAGE): Promise<Found> {
  await prepare();
  const { sql, count, params } = finding(text, kind, byTime, { ...more, limit });
  const items = await db.query<Item>(sql, params);
  return { items, total: items.length < limit ? items.length : ((await db.query<{ n: number }>(count, params))[0]?.n ?? items.length) };
}

export interface Group {
  id: string;
  name: string;
  at: number;
  /** 里面有几条。 */
  n: number;
}
export async function groups(): Promise<Group[]> {
  await prepare();
  return db.query<Group>("SELECT g.id, g.name, g.at, count(i.id) AS n FROM item_groups g LEFT JOIN items i ON i.group_id = g.id GROUP BY g.id ORDER BY g.at");
}
const shareGroup = ({ id, name, at }: Omit<Group, "n">): SyncItem => ({ key: GROUP + id, value: { name }, made: at });
/** 新建一个分组，把这几条放进去。 */
export async function addGroup(name: string, ids: string[] = []): Promise<string> {
  const group = { id: crypto.randomUUID() as string, name: name.trim(), at: Date.now() };
  await db.query("INSERT INTO item_groups (id, name, at) VALUES (?, ?, ?)", [group.id, group.name, group.at]);
  await sync.put([shareGroup(group)]);
  await putIn(ids, group.id);
  return group.id;
}
export async function renameGroup(group: Group, name: string): Promise<void> {
  await db.query("UPDATE item_groups SET name = ?2 WHERE id = ?1", [group.id, name.trim()]);
  await sync.put([shareGroup({ ...group, name: name.trim() })]);
  touch();
}
const ungroup = (id: string) => [{ sql: "DELETE FROM item_groups WHERE id = ?", params: [id] }, { sql: "UPDATE items SET group_id = '' WHERE group_id = ?", params: [id] }];
/** 只去掉分组，里面的条目留下。 */
export async function removeGroup(id: string): Promise<void> {
  const inside = await db.query<{ id: string }>("SELECT id FROM items WHERE group_id = ?", [id]);
  await db.run(ungroup(id));
  await sync.put([{ key: GROUP + id, deleted: true }]);
  await share(inside.map((one) => one.id));
  touch();
}
/** 放进一个分组；空的是拿出来。 */
export async function putIn(ids: string[], group: string): Promise<void> {
  await db.query("UPDATE items SET group_id = ?1 WHERE id IN (SELECT value FROM json_each(?2))", [group, JSON.stringify(ids)]);
  await share(ids);
  touch();
}

export interface Source {
  source: string;
  name: string;
  n: number;
}
/** 最常从哪些应用复制。 */
export async function sources(): Promise<Source[]> {
  await prepare();
  return db.query<Source>("SELECT source, max(source_name) AS name, count(*) AS n FROM items GROUP BY source ORDER BY n DESC LIMIT 8");
}
export interface Totals {
  kinds: Partial<Record<Filter, number>>;
  sources: Source[];
  size: number;
  /** 每类占多大。 */
  sizes: Partial<Record<Kind, number>>;
}
/** 每类有几条，最常从哪些应用复制，一共占多大。 */
export async function totals(): Promise<Totals> {
  await prepare();
  const [kinds, from] = await Promise.all([
    db.query<{ kind: Kind; n: number; pinned: number; size: number }>("SELECT kind, count(*) AS n, sum(pinned) AS pinned, sum(size) AS size FROM items GROUP BY kind"),
    sources(),
  ]);
  const sum = (key: "n" | "pinned" | "size") => kinds.reduce((all, one) => all + one[key], 0);
  return { kinds: { ...Object.fromEntries(kinds.map((one) => [one.kind, one.n])), all: sum("n"), pinned: sum("pinned") }, sources: from, size: sum("size"), sizes: Object.fromEntries(kinds.map((one) => [one.kind, one.size])) };
}

/** 最近复制的几条，不管置顶。 */
export const recent = (count: number) => db.query<Item>(`SELECT ${COLUMNS} FROM items ORDER BY at DESC LIMIT ?`, [count]);
export async function pinnedCount(): Promise<number> {
  await prepare();
  return (await db.query<{ n: number }>("SELECT count(*) AS n FROM items WHERE pinned = 1"))[0]?.n ?? 0;
}
export const byId = async (id: string) => (await db.query<Item>(`SELECT ${COLUMNS} FROM items WHERE id = ?`, [id]))[0];

/** 比它新的有几条，好知道要读多少才看得到它。 */
export const newerThan = async (at: number) => (await db.query<{ n: number }>("SELECT count(*) AS n FROM items WHERE at > ?", [at]))[0]?.n ?? 0;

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

/** 能撤销多久。 */
const UNDO_MS = 8000;
/** 刚删了几条，还能撤销；`0` 是没有。 */
export const undoable = signal(0);
let undoing: ReturnType<typeof setTimeout> | undefined;

/** 用户亲手删的。先挪开，过一会儿没撤销才真的删，别的电脑到那时也删。 */
export async function remove(ids: string[]): Promise<void> {
  if (!ids.length) return;
  await settle(); // 上一批不等了
  const these = [JSON.stringify(ids)];
  await db.run([
    { sql: "INSERT INTO gone SELECT * FROM items WHERE id IN (SELECT value FROM json_each(?))", params: these },
    { sql: "DELETE FROM items WHERE id IN (SELECT value FROM json_each(?))", params: these },
  ]);
  undoable.set(ids.length);
  undoing = setTimeout(() => void settle().catch((error: unknown) => console.warn(String(error))), UNDO_MS);
  touch();
}
/** 撤销刚才的删除。这中间又复制过同样的，留新的那条。 */
export async function undo(): Promise<void> {
  clearTimeout(undoing);
  undoable.set(0);
  await db.run([{ sql: "INSERT OR IGNORE INTO items SELECT * FROM gone" }, { sql: "DELETE FROM gone" }]);
  touch();
}
/** 真的删掉。没等到这一步就退出了的，下次打开时补上。 */
export async function settle(): Promise<void> {
  clearTimeout(undoing);
  undoable.set(0);
  const ids = (await db.query<{ id: string }>("SELECT id FROM gone WHERE id NOT IN (SELECT id FROM items)")).map((one) => one.id);
  await db.run([{ sql: "DELETE FROM gone" }]);
  if (!ids.length) return;
  await sync.put(ids.map((key) => ({ key, deleted: true })));
  await clipboard.forget(ids);
}

async function drop(ids: string[]): Promise<void> {
  if (!ids.length) return;
  await db.query("DELETE FROM items WHERE id IN (SELECT value FROM json_each(?))", [JSON.stringify(ids)]);
  await clipboard.forget(ids);
  touch();
}

/** 删掉最近 `minutes` 分钟的；`null` 是不管什么时候的。`all` 是连特意留着的也删。马上删，不能撤销。返回删了几条。 */
export async function clear(minutes: number | null, all = false, now = Date.now()): Promise<number> {
  const since = minutes === null ? 0 : now - minutes * 60_000;
  // 用过一次时间就变成刚才，所以“最近 5 分钟”里也会有很久以前留下的
  const old = await db.query<{ id: string }>(`SELECT id FROM items WHERE at >= ?${all ? "" : ` AND NOT ${KEPT}`}`, [since]);
  const ids = old.map((x) => x.id);
  if (ids.length) await sync.put(ids.map((key) => ({ key, deleted: true })));
  await drop(ids);
  return ids.length;
}

/** 照这样留，哪些要删：过期的，和放不下的，从最旧的算起。`days` 是 `0` 就不看时间，`mega` 是最多多少 MB。 */
export async function extra(days: number, mega: number, now = Date.now()): Promise<string[]> {
  const old = await db.query<{ id: string }>(
    `SELECT id FROM (SELECT id, at, kept, sum(size) OVER (ORDER BY kept DESC, at DESC, id) AS total FROM (SELECT id, at, size, ${KEPT} AS kept FROM items))
     WHERE kept = 0 AND (at < ?1 OR total > ?2)`,
    [days ? now - days * DAY : 0, mega * 1_048_576],
  );
  return old.map((x) => x.id);
}
export const limits = () => ({ days: Number(setting("keep") ?? 90), mega: Math.max(1, Number(setting("limit")) || 1024) });
/** 按设置清掉该清的。 */
export async function trim(now = Date.now()): Promise<void> {
  const { days, mega } = limits();
  const ids = await extra(days, mega, now);
  if (!ids.length) return;
  await sync.forget(ids);
  await drop(ids);
}

export async function pin(id: string, on: boolean): Promise<void> {
  // 新置顶的排最前
  await db.query("UPDATE items SET pinned = ?1, rank = (SELECT coalesce(min(rank), 0) - 1 FROM items WHERE pinned = 1) WHERE id = ?2", [on, id]);
  await share([id]);
  touch();
}

/** 把 `id` 挪到另一条现在的位置，或者往前、往后挪几个。 */
export function placed(ids: string[], id: string, to: string | number): string[] {
  const from = ids.indexOf(id);
  const at = typeof to === "string" ? ids.indexOf(to) : Math.min(Math.max(from + to, 0), ids.length - 1);
  if (from < 0 || at < 0) return ids;
  const rest = ids.filter((one) => one !== id);
  rest.splice(at, 0, id);
  return rest;
}
export async function movePin(id: string, to: string | number): Promise<void> {
  const now = (await db.query<{ id: string }>("SELECT id FROM items WHERE pinned = 1 ORDER BY rank, at DESC")).map((one) => one.id);
  const next = placed(now, id, to);
  if (next.every((one, i) => one === now[i])) return;
  await db.run(next.map((one, i) => ({ sql: "UPDATE items SET rank = ?2 WHERE id = ?1", params: [one, i] })));
  await share(next);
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
  return dateOf(at, now);
}
/** 几月几日，不是今年的带年份。 */
function dateOf(at: number, now = Date.now()): string {
  const [then, today] = [new Date(at), new Date(now)];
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
