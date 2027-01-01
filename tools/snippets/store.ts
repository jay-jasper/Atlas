// 片段存在数据库里。这里管存、找、删，不管界面。
import { db, say, sync, type SyncChange, type SyncItem, type Value } from "atlas-sdk";
import { platform, signal } from "nsh";
import type { Incoming } from "./imports";

export interface Snippet {
  id: string;
  name: string;
  body: string;
  /** 带格式，用 Markdown 写。 */
  rich: number;
  keyword: string;
  /** 逗号分开。 */
  tags: string;
  pinned: number;
  updated: number;
  /** 上次插入是什么时候，没用过是 0。只管本机。 */
  used: number;
  /** 删掉的时间；没删是 `null`。 */
  deleted: number | null;
  /** 只在这些应用里展开，一行一个编号；空的是都展开。 */
  apps: string;
  /** 跟着打缩写时的大小写变。 */
  cased: number;
}

export type Draft = Pick<Snippet, "name" | "body" | "keyword" | "tags" | "apps"> & { rich: boolean; cased: boolean };
export const EMPTY: Draft = { name: "", body: "", keyword: "", tags: "", apps: "", rich: false, cased: false };
export const draftOf = ({ name, body, keyword, tags, apps, rich, cased }: Pick<Snippet, keyof Draft>): Draft => ({ name, body, keyword, tags, apps, rich: rich === 1, cased: cased === 1 });
export const appsOf = (s: { apps: string }) => s.apps.split("\n").filter(Boolean);

/** Windows 上应用的编号是 `outlook.exe`，或者带 `!` 的商店应用；Mac 上是 `com.apple.mail`。 */
const ofWindows = (id: string) => id.toLowerCase().endsWith(".exe") || id.includes("!");
/** 限定的应用里，这个系统上的那几个。 */
export const appsHere = (s: { apps: string }, windows = platform.os === "windows") => appsOf(s).filter((id) => ofWindows(id) === windows);
/**
 * 交给 Atlas 听的缩写。限定的全是另一个系统的应用，是同步过来的：在这里哪个应用都对不上，就不限定，不然它永远不展开。
 * 同一个缩写有好几条、靠应用分开的，不限定会分不清，照旧。
 */
export function triggersOf(list: Snippet[], windows = platform.os === "windows"): { id: string; text: string; apps?: string[] }[] {
  const count = new Map<string, number>();
  for (const s of list) if (s.keyword) count.set(plain(s.keyword), (count.get(plain(s.keyword)) ?? 0) + 1);
  return list.filter((s) => s.keyword).map((s) => {
    const free = appsHere(s, windows).length === 0 && count.get(plain(s.keyword)) === 1;
    return { id: s.id, text: s.keyword, ...(s.apps && !free && { apps: appsOf(s) }) };
  });
}

export const LONGEST = 65_000;
const DAY = 86_400_000;
/** 删掉的留多少天。 */
export const KEPT_DAYS = 30;

/** 全部片段。最多几百条，都放在内存里，展开时不用等。 */
const all = signal<Snippet[]>([]);
export const everything = () => all();
export const alive = () => all().filter((s) => s.deleted === null);
/** 最近用过的几条，菜单栏里列。 */
export const recentOf = (all: Snippet[]) => all.filter((s) => s.used > 0).sort((a, b) => b.used - a.used).slice(0, 5);
export const byId = (id: string) => all().find((s) => s.id === id);
export const byName = (name: string) => alive().find((s) => s.name === name)?.body;
export const tagsOf = (s: Pick<Snippet, "tags">) => s.tags.split(/[,，]/).map((t) => t.trim()).filter(Boolean);
export const allTags = () => [...new Set(alive().flatMap(tagsOf))].sort();

/** 片段库左边的一格；标签写成 `#标签`。 */
export const belongs = (s: Snippet, shelf: string): boolean =>
  shelf === "deleted" ? s.deleted !== null
    : s.deleted === null && (shelf === "all" || (shelf === "used" && s.used > 0) || (shelf === "pinned" && s.pinned === 1) || (shelf === "keyword" && s.keyword !== "") || (shelf.startsWith("#") && tagsOf(s).includes(shelf.slice(1))));

const COLUMNS = "id, name, body, rich, keyword, tags, pinned, updated, used, deleted, apps, cased";
const reload = async () => void all.set(await db.query<Snippet>(`SELECT ${COLUMNS} FROM snippets ORDER BY pinned DESC, max(used, updated) DESC`));

export async function prepare(now = Date.now()): Promise<void> {
  await db.run([
    {
      sql: `CREATE TABLE IF NOT EXISTS snippets (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, body TEXT NOT NULL, rich INTEGER NOT NULL DEFAULT 0, keyword TEXT NOT NULL DEFAULT '',
        tags TEXT NOT NULL DEFAULT '', pinned INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0,
        deleted INTEGER, search TEXT NOT NULL, pinyin TEXT NOT NULL, apps TEXT NOT NULL DEFAULT '', cased INTEGER NOT NULL DEFAULT 0)`,
    },
    { sql: "DELETE FROM snippets WHERE deleted < ?", params: [now - KEPT_DAYS * DAY] },
  ]);
  // 能按应用展开以前建的表
  const columns = await db.query<{ name: string }>("PRAGMA table_info(snippets)");
  if (!columns.some((one) => one.name === "apps")) {
    await db.run([{ sql: "ALTER TABLE snippets ADD COLUMN apps TEXT NOT NULL DEFAULT ''" }, { sql: "ALTER TABLE snippets ADD COLUMN cased INTEGER NOT NULL DEFAULT 0" }]);
  }
  await reload();
}

/** 每个词都要在，原文、全拼、首字母哪个对上都算。返回编号，顺序和列表一样。 */
export async function matching(text: string): Promise<Set<string> | null> {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const where = words.map((_, i) => `(instr(search, ?${i + 1}) OR instr(pinyin, ?${i + 1}))`).join(" AND ");
  return new Set((await db.query<{ id: string }>(`SELECT id FROM snippets WHERE ${where}`, words)).map((r) => r.id));
}

const put = (id: string, draft: Draft, now: number): { sql: string; params: Value[] } => ({
  sql: `INSERT INTO snippets (id, name, body, rich, keyword, tags, updated, search, pinyin, apps, cased) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, pinyin(?8), ?9, ?10)
        ON CONFLICT (id) DO UPDATE SET name = ?2, body = ?3, rich = ?4, keyword = ?5, tags = ?6, updated = ?7, search = ?8, pinyin = pinyin(?8), apps = ?9, cased = ?10`,
  params: [id, draft.name, draft.body, draft.rich, draft.keyword, draft.tags, now, `${draft.name}\n${draft.keyword}\n${draft.tags}\n${draft.body}`.toLowerCase(), draft.apps, draft.cased],
});

/** 几台电脑之间同步的内容。`used` 只影响本机的排列，不同步。 */
type Shared = Omit<Snippet, "id" | "updated" | "used">;
/** 还没有后两样的电脑传来的，补上。 */
const drafted = (v: Shared) => draftOf({ ...v, rich: Number(v.rich), apps: v.apps ?? "", cased: v.cased ?? 0 });
const toShare = (s: Snippet): SyncItem => {
  const { id, updated: _, used: __, ...value } = s;
  // 删掉的还留在"最近删除"里，所以内容也带着
  return { key: id, value, deleted: s.deleted !== null };
};
const share = (ids: string[]) => sync.put(ids.map((id) => byId(id)).filter((s) => s !== undefined).map(toShare));

/** 收下别的电脑的改动。两边同时改了的，本机那一份放进"最近删除"。 */
export async function receive(changes: SyncChange[], now = Date.now()): Promise<void> {
  const copies: string[] = [];
  await db.run(changes.flatMap(({ key, value, at, lost }) => {
    const v = value as Shared | null;
    if (!v || (v.deleted !== null && v.deleted < now - KEPT_DAYS * DAY)) return [{ sql: "DELETE FROM snippets WHERE id = ?", params: [key] }];
    const steps = [put(key, drafted(v), at), { sql: "UPDATE snippets SET pinned = ?2, deleted = ?3 WHERE id = ?1", params: [key, v.pinned, v.deleted] }];
    const mine = lost as Shared | null;
    if (mine && mine.body !== v.body) {
      const id: string = crypto.randomUUID();
      copies.push(id);
      steps.push(
        put(id, { ...drafted(mine), keyword: "", name: say(`${mine.name}（同步时被替换的版本）`, `${mine.name} (replaced by sync)`) }, now),
        { sql: "UPDATE snippets SET deleted = ?2 WHERE id = ?1", params: [id, now] },
      );
    }
    return steps;
  }));
  await reload();
  await share(copies);
}

export const follow = () => sync.follow({ all: () => all().map((s) => ({ ...toShare(s), made: s.updated, at: s.updated })), apply: receive });

/** 存进去以后是什么样：名字留空就用第一行。 */
export const settle = (draft: Draft): Draft => ({ ...draft, name: draft.name.trim() || draft.body.trim().split("\n")[0]!.slice(0, 60), keyword: draft.keyword.trim() });

export async function save(draft: Draft, id: string = crypto.randomUUID()): Promise<void> {
  await db.run([put(id, settle(draft), Date.now())]);
  await reload();
  await share([id]);
}

/** 几条一起改，要么都成，要么都不改。每条的参数第一个是编号。 */
const changeAll = async (steps: { sql: string; params: Value[] }[]) => {
  if (!steps.length) return;
  await db.run(steps);
  await reload();
  await share(steps.map(({ params }) => String(params[0])));
};
const change = (sql: string, params: Value[]) => changeAll([{ sql, params }]);
export const pin = (id: string, on: boolean) => change("UPDATE snippets SET pinned = ?2, updated = ?3 WHERE id = ?1", [id, on, Date.now()]);
export async function used(id: string): Promise<void> {
  await db.query("UPDATE snippets SET used = ?2 WHERE id = ?1", [id, Date.now()]);
  await reload();
}
export const remove = (id: string) => change("UPDATE snippets SET deleted = ?2, updated = ?2 WHERE id = ?1", [id, Date.now()]);
export const removeAll = (ids: string[], now = Date.now()) => changeAll(ids.map((id) => ({ sql: "UPDATE snippets SET deleted = ?2, updated = ?2 WHERE id = ?1", params: [id, now] })));
export const pinAll = (ids: string[], on: boolean, now = Date.now()) => changeAll(ids.map((id) => ({ sql: "UPDATE snippets SET pinned = ?2, updated = ?3 WHERE id = ?1", params: [id, on, now] })));
/** 给几条都加上标签，本来就有的不动。 */
export const tagAll = (ids: string[], tag: string, now = Date.now()) =>
  changeAll(ids.flatMap((id) => {
    const s = byId(id);
    const tags = s ? [...new Set([...tagsOf(s), ...tagsOf({ tags: tag })])] : [];
    return s && tags.length > tagsOf(s).length ? [put(id, { ...draftOf(s), tags: tags.join(", ") }, now)] : [];
  }));
export async function erase(...ids: string[]): Promise<void> {
  await sync.put(ids.map((key) => ({ key, deleted: true })));
  await changeAll(ids.map((id) => ({ sql: "DELETE FROM snippets WHERE id = ?1", params: [id] })));
}
/** 找回来。缩写已经给了别的片段，就不带缩写。 */
export function recover(snippet: Snippet): Promise<void> {
  const keyword = taken(snippet) ? "" : snippet.keyword;
  return change("UPDATE snippets SET deleted = NULL, keyword = ?2, updated = ?3 WHERE id = ?1", [snippet.id, keyword, Date.now()]);
}

/** 比较缩写时，全角和半角、大写和小写当作相同。 */
export const plain = (keyword: string) =>
  keyword.replace(/[\uff01-\uff5e]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replaceAll("。", ".").toLowerCase();

const common = (a: string, b: string) => appsOf({ apps: a }).some((app) => appsOf({ apps: b }).includes(app));
/** 同一个缩写会不会抢：都没写应用，或者写了同一个。一边写了一边没写的不算，在那些应用里写了的优先。 */
export const clash = (a: string, b: string) => (!a && !b) || common(a, b);

type Key = Pick<Draft, "keyword" | "apps">;
/** 已经用了这个缩写、应用也重叠的片段。 */
export const taken = ({ keyword, apps }: Key, except?: string) =>
  keyword ? alive().find((s) => s.id !== except && s.keyword && plain(s.keyword) === plain(keyword) && clash(s.apps, apps)) : undefined;

/** 一个是另一个的开头，短的会先触发。 */
export const overlaps = ({ keyword, apps }: Key, except?: string) => {
  const mine = plain(keyword);
  return keyword ? alive().filter((s) => {
    const other = plain(s.keyword);
    return s.id !== except && other && other !== mine && (other.startsWith(mine) || mine.startsWith(other)) && (!s.apps || !apps || common(s.apps, apps));
  }) : [];
};

export type Verdict = "new" | "exists" | "keyword";
/** 每一条导入以后会怎样：已经有的跳过，缩写重复的不带缩写。 */
export function sort(incoming: Incoming[]): { one: Incoming; verdict: Verdict }[] {
  const known = new Set(alive().map((s) => `${s.name}\n${s.body}`));
  const keywords = alive().filter((s) => s.keyword).map((s) => ({ short: plain(s.keyword), apps: s.apps }));
  return incoming.map((one) => {
    const key = `${one.name}\n${one.body}`;
    if (known.has(key)) return { one, verdict: "exists" };
    known.add(key);
    const short = plain(one.keyword);
    const apps = (one.apps ?? []).join("\n");
    if (short && (/\s/.test(short) || keywords.some((k) => k.short === short && clash(k.apps, apps)))) return { one, verdict: "keyword" };
    if (short) keywords.push({ short, apps });
    return { one, verdict: "new" };
  });
}

export async function bring(incoming: Incoming[]): Promise<number> {
  const now = Date.now();
  const wanted = sort(incoming).filter((s) => s.verdict !== "exists");
  const ids = wanted.map((): string => crypto.randomUUID());
  await db.run(wanted.flatMap(({ one, verdict }, i) => [
    put(ids[i]!, { name: one.name, body: one.body.slice(0, LONGEST), rich: one.rich === true, keyword: verdict === "keyword" ? "" : one.keyword, tags: one.tags.join(", "), apps: (one.apps ?? []).join("\n"), cased: one.cased === true }, now),
    ...(one.pinned ? [{ sql: "UPDATE snippets SET pinned = ?2 WHERE id = ?1", params: [ids[i]!, true] }] : []),
  ]));
  await reload();
  await share(ids);
  return wanted.length;
}

/** Raycast 能读的 JSON。`rich` 以后的几样是我们自己加的，导回来时才不丢。 */
export const exported = () =>
  JSON.stringify(alive().map((s) => ({ name: s.name, text: s.body, ...(s.keyword && { keyword: s.keyword }), ...(s.tags && { tags: tagsOf(s) }), ...(s.rich && { rich: true }), ...(s.pinned && { pinned: true }), ...(s.apps && { apps: appsOf(s) }), ...(s.cased && { cased: true }) })), null, 2);
