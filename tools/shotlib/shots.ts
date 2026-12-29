// 截图文件夹里有什么：列表、图上的字、小图。面板和大窗口共用。
import { db, program } from "atlas-sdk";
import { signal } from "nsh";
import { saved } from "../shared/saved";
import type { Shot } from "./wall";

export const ask = <T,>(...args: string[]) => program.json<T>("shotlib", args, { seconds: 120 });
export const stars = saved<string[]>("stars", []);
export const shots = signal<Shot[] | null>(null);
/** 图上的字，按路径。认过的才有。 */
export const texts = signal<Record<string, string>>({});
/** 还有几张没认字。 */
export const unread = signal(0);
/** 刚移到废纸篓的：原来在哪、现在在哪，挨着放。 */
export const trashed = signal<string[]>([]);

const ready = db.run([
  { sql: "CREATE TABLE IF NOT EXISTS known (path TEXT PRIMARY KEY, at INTEGER NOT NULL, text TEXT, image TEXT)" },
  { sql: "DROP TABLE IF EXISTS shots" }, // 以前的小图太小，铺成墙会糊
]);
const times = new Map<string, number>();
const keep = (path: string, column: "text" | "image", value: string) => ({
  sql: `INSERT INTO known (path, at, ${column}) VALUES (?1, ?2, ?3) ON CONFLICT (path) DO UPDATE SET ${column} = ?3`, params: [path, times.get(path) ?? 0, value],
});

let last: Promise<unknown> = Promise.resolve();
/** 重新看一遍文件夹。一次一个，后叫的一定看得到先做完的事。 */
export function load(): Promise<void> {
  const mine = last.catch(() => {}).then(look);
  last = mine;
  return mine;
}
async function look(): Promise<void> {
  await ready;
  const list = (await ask<Shot[]>("list")).sort((a, b) => b.at - a.at);
  const old = await db.query<{ path: string; at: number; text: string | null }>("SELECT path, at, text FROM known");
  times.clear();
  for (const s of list) times.set(s.path, s.at);
  // 文件没了、换了的，记录也删掉
  const gone = old.filter((o) => times.get(o.path) !== o.at);
  if (gone.length) await db.run(gone.map((o) => ({ sql: "DELETE FROM known WHERE path = ?", params: [o.path] })));
  for (const { path } of gone) pictures.delete(path);
  texts.set(Object.fromEntries(old.flatMap((o) => (times.get(o.path) === o.at && o.text !== null ? [[o.path, o.text]] : []))));
  shots.set(list);
  void read().catch((error: unknown) => console.warn(String(error)));
}

let reading = false;
/** 一次四张，边认边能搜。 */
async function read(): Promise<void> {
  if (reading) return;
  reading = true;
  try {
    for (;;) {
      const todo = (shots() ?? []).filter((s) => !s.video && texts()[s.path] === undefined);
      unread.set(todo.length);
      if (!todo.length) return;
      const found = await ask<{ path: string; text: string }[]>("read", ...todo.slice(0, 4).map((s) => s.path));
      texts.update((all) => ({ ...all, ...Object.fromEntries(found.map((f) => [f.path, f.text])) }));
      // 认的时候可能已经删了
      await db.run(found.filter((f) => times.has(f.path)).map((f) => keep(f.path, "text", f.text)));
    }
  } finally {
    reading = false;
  }
}

/** 内存里最多留几张小图，多的下次从数据库拿。引擎一共只有 128 MB。 */
const MOST = 240;
const BATCH = 12;
const pictures = new Map<string, Promise<string>>();
const wanted = new Map<string, (src: string) => void>();
let fetching = false;
/** 小图，看到了才要。读不出来是空的。 */
export function picture(path: string): Promise<string> {
  const had = pictures.get(path);
  pictures.delete(path); // 重新放到最后，最久没看的在前面
  const src = had ?? new Promise<string>((resolve) => wanted.set(path, resolve));
  pictures.set(path, src);
  if (pictures.size > MOST) pictures.delete(pictures.keys().next().value!);
  if (!fetching && wanted.size) {
    fetching = true;
    setTimeout(() => void fetchAll(), 16); // 等同一屏的都来要，一起拿
  }
  return src;
}
async function fetchAll(): Promise<void> {
  while (wanted.size) {
    // 后来的先拿：翻得快时，最后要的才是正看着的
    const batch = [...wanted].slice(-BATCH);
    for (const [path] of batch) wanted.delete(path);
    const found = new Map<string, string>();
    try {
      await ready;
      const paths = batch.map(([path]) => path);
      const rows = await db.query<{ path: string; image: string }>(`SELECT path, image FROM known WHERE image IS NOT NULL AND path IN (${paths.map(() => "?").join(", ")})`, paths);
      for (const row of rows) found.set(row.path, row.image);
      const missing = paths.filter((path) => !found.has(path));
      if (missing.length) {
        const made = (await ask<{ path: string; image: string }[]>("small", ...missing)).filter((one) => one.image);
        for (const one of made) found.set(one.path, one.image);
        await db.run(made.filter((one) => times.has(one.path)).map((one) => keep(one.path, "image", one.image)));
      }
    } catch (error) {
      console.warn(String(error));
    }
    for (const [path, done] of batch) {
      if (!found.has(path)) pictures.delete(path); // 没读成的，下次再试
      done(found.get(path) ?? "");
    }
  }
  fetching = false;
}

/** 返回没能移走的有几张。 */
export async function trash(paths: string[]): Promise<number> {
  const moved = await ask<[string, string][]>("trash", ...paths);
  trashed.set(moved.flat());
  await load();
  return paths.filter((path) => !moved.some(([from]) => from === path)).length;
}
export async function putBack(): Promise<void> {
  await ask("back", ...trashed());
  trashed.set([]);
  await load();
}
export const toggleStar = (paths: string[]) => {
  const all = stars();
  return stars.set(paths.every((p) => all.includes(p)) ? all.filter((p) => !paths.includes(p)) : [...new Set([...all, ...paths])]);
};
