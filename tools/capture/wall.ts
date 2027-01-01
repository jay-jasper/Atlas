// 照片墙怎么排、怎么找。只算，不碰界面。
import { say } from "atlas-sdk";

export interface Shot {
  path: string;
  at: number;
  size: number;
  video: boolean;
  ours: boolean;
  width: number;
  height: number;
}
export const nameOf = (path: string) => path.split(/[\\/]/).at(-1)!;

/** 时间前面那几个字说明是哪个工具存的，例如“长截图”；后面可能有应用名和编号。用户自己放进来的是空的。 */
const NAMED = /^(.+?) \d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d(?: (.*))?\.\w+$/;
export const sourceOf = (s: Shot) => (s.ours && NAMED.exec(nameOf(s.path))?.[1]) || "";
/** 截的是哪个应用。设置里开了“名字里带上应用”才有；重名加的数字不算。 */
export const appOf = (s: Shot) => (s.ours && NAMED.exec(nameOf(s.path))?.[2]?.replace(/ ?\(?\d+\)?$/, "")) || "";
/** 滚出来的，或者高得一眼看不完的。 */
export const isLong = (s: Shot) => !s.video && (/^(长截图|Long|Scroll)/i.test(sourceOf(s)) || s.height > s.width * 2.4);

/** 每个词都要在名字或图上的字里。 */
export function matching(all: Shot[], texts: Record<string, string>, query: string): Shot[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return all;
  return all.filter((s) => {
    const text = `${nameOf(s.path)} ${texts[s.path] ?? ""}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** 拼图最多几张，再多就看不清了。 */
export const MOST = 20;
/** 和前一张或后一张换。 */
export const swapped = (all: string[], at: number, by: 1 | -1) => all.map((one, n) => (n === at ? all[at + by] ?? one : n === at + by && all[at] !== undefined ? all[at]! : one));

const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0);
export function dayOf(at: number, now = Date.now()): string {
  const days = Math.round((midnight(now) - midnight(at)) / 86_400_000);
  if (days <= 0) return say("今天", "Today");
  if (days === 1) return say("昨天", "Yesterday");
  const then = new Date(at);
  const date = say(`${then.getMonth() + 1} 月 ${then.getDate()} 日`, then.toDateString().slice(4, 10));
  if (then.getFullYear() !== new Date(now).getFullYear()) return say(`${then.getFullYear()} 年 ${date}`, `${date}, ${then.getFullYear()}`);
  return `${date} ${say(`周${"日一二三四五六"[then.getDay()]}`, then.toDateString().slice(0, 3))}`;
}

/** 太长、太扁的只露一部分，不然长截图只剩一条线。 */
const ratioOf = (s: Shot) => (s.width && s.height ? Math.min(3.2, Math.max(0.45, s.width / s.height)) : 1.5);
export interface Tile {
  shot: Shot;
  width: number;
}
export type Line = { id: string; day: string; count: number } | { id: string; height: number; tiles: Tile[] };

/** 按天分段；一行里每张一样高，铺满整行。每天最后一行不硬撑，和上一行一样高。 */
export function layOut(shots: Shot[], width: number, height: number, gap: number, now = Date.now()): Line[] {
  const out: Line[] = [];
  let row: Shot[] = [];
  let sum = 0;
  let last = height;
  const flush = (full: boolean) => {
    if (!row.length) return;
    const high = full ? (width - gap * (row.length - 1)) / sum : last;
    last = high;
    out.push({ id: row[0]!.path, height: high, tiles: row.map((shot) => ({ shot, width: ratioOf(shot) * high })) });
    row = [];
    sum = 0;
  };
  let head: { id: string; day: string; count: number } | undefined;
  for (const shot of shots) {
    const day = dayOf(shot.at, now);
    if (day !== head?.day) {
      flush(false);
      last = height;
      out.push((head = { id: `day ${day}`, day, count: 0 }));
    }
    head.count++;
    row.push(shot);
    sum += ratioOf(shot);
    if (sum * height + gap * (row.length - 1) >= width) flush(true);
  }
  flush(false);
  return out;
}

/** 从 `path` 往上或往下一行，找横向最近的那张。 */
export function beside(lines: Line[], path: string, by: 1 | -1, gap: number): string {
  const rows = lines.flatMap((line) => ("tiles" in line ? [line.tiles] : []));
  const middles = (tiles: Tile[]) => {
    let x = 0;
    return tiles.map((t) => ({ path: t.shot.path, x: (x += t.width + gap) - gap - t.width / 2 }));
  };
  const at = rows.findIndex((tiles) => tiles.some((t) => t.shot.path === path));
  const next = rows[at + by];
  if (at < 0 || !next) return path;
  const from = middles(rows[at]!).find((m) => m.path === path)!.x;
  return middles(next).reduce((a, b) => (Math.abs(b.x - from) < Math.abs(a.x - from) ? b : a)).path;
}
