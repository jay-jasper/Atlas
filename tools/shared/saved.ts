// 工具记住的一点东西，按名字存成 JSON，放在自己的加密数据库里。
import { db } from "atlas-sdk";
import { signal } from "nsh";

let ready: Promise<unknown> | undefined;
const open = () => (ready ??= db.run([{ sql: "CREATE TABLE IF NOT EXISTS saved (name TEXT PRIMARY KEY, value TEXT NOT NULL)" }]));

export interface Saved<T> {
  (): T;
  /** 等读好了再给现在的；读不到会抛错，不当成空的。 */
  readonly ready: Promise<T>;
  set: (value: T) => Promise<void>;
}
export function saved<T>(name: string, first: T): Saved<T> {
  const now = signal(first);
  let changed = false;
  const load = async () => {
    await open();
    const [row] = await db.query<{ value: string }>("SELECT value FROM saved WHERE name = ?", [name]);
    if (row && !changed) now.set(JSON.parse(row.value) as T);
    return now();
  };
  const reading = load();
  reading.catch((error: unknown) => console.warn(String(error)));
  const made = Object.assign(() => now(), {
    async set(value: T) {
      await reading; // 没读到旧的就不写，免得盖掉
      changed = true;
      now.set(value);
      await db.query("INSERT OR REPLACE INTO saved (name, value) VALUES (?, ?)", [name, JSON.stringify(value)]);
    },
  });
  // 每次现取：`set` 过以后，等到的不能还是刚读出来的那份
  return Object.defineProperty(made, "ready", { get: () => reading.then(() => now()) }) as unknown as Saved<T>;
}
