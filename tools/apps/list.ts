// 一张应用表：装了什么、占多大、多久没用；查过新版本的，把查到的并到同一行。
import { say } from "atlas-sdk";

export interface App {
  path: string;
  name: string;
  version: string;
  size: number;
  running: boolean;
  icon: string;
  /** 上次用是什么时候，系统没记就没有。 */
  used?: number;
}
export interface Update {
  path: string;
  name: string;
  version: string;
  newer: boolean;
  /** 查到的版本，没查到就没有。 */
  found?: string;
  from?: string;
  go?: { open?: string; launch?: string; copy?: string };
}
/** `size` 没有的是用 Homebrew 装的命令行程序，只能更新。 */
export interface Row extends Omit<App, "size" | "running" | "icon">, Partial<Pick<App, "size" | "running" | "icon">> {
  update?: Update;
}
export type By = "name" | "size" | "used";
export interface Wanted { newer: boolean; text: string; by: By; down: boolean }

export function rows(apps: App[], found: Record<string, Update>, { newer, text, by, down }: Wanted): Row[] {
  const known = new Set(apps.map((a) => a.path));
  const all: Row[] = [
    ...apps.map((a) => ({ ...a, update: found[a.path] })),
    ...Object.values(found).filter((u) => u.newer && u.path.startsWith("brew:") && !known.has(u.path)).map((u) => ({ path: u.path, name: u.name, version: u.version, update: u })),
  ];
  const wanted = text.trim().toLowerCase();
  const value = (row: Row) => (by === "size" ? row.size : row.used);
  const order = (a: Row, b: Row) => {
    if (by === "name") return a.name.localeCompare(b.name) * (down ? -1 : 1);
    const [x, y] = [value(a), value(b)];
    // 没有数的不管怎么排都在最后
    if (x === undefined || y === undefined) return Number(x === undefined) - Number(y === undefined) || a.name.localeCompare(b.name);
    return (x - y) * (down ? -1 : 1) || a.name.localeCompare(b.name);
  };
  return all.filter((row) => (!newer || row.update?.newer) && row.name.toLowerCase().includes(wanted)).sort(order);
}

export function ago(at: number | undefined, now = Date.now()): string {
  if (!at) return "";
  const days = Math.floor((now - at) / 86_400_000);
  return days < 1 ? say("今天", "Today") : days < 60 ? say(`${days} 天前`, `${days} d ago`) : say(`${Math.round(days / 30)} 个月前`, `${Math.round(days / 30)} mo ago`);
}
