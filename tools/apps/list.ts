// 一张应用表：装了什么、占多大、多久没用；查过新版本的，把查到的并到同一行。
import { say } from "atlas-sdk";

export interface App {
  path: string;
  id: string;
  name: string;
  /** 用来找的：名字、全拼、首字母。 */
  find: string;
  version: string;
  /** 还没量完、量不到的没有。 */
  size?: number;
  running: boolean;
  icon?: string;
  /** 上次用是什么时候，系统没记就没有。 */
  used?: number;
  /** 从哪装的。别的都是自己下载的。 */
  by?: "store" | "brew";
}
/** `unlike` 是编号方式不同，比不出来；`none` 没有地方可查；`failed` 没问成。 */
export type State = "newer" | "same" | "unlike" | "none" | "failed";
export interface Update {
  path: string;
  name: string;
  version: string;
  state: State;
  /** 查到的版本，没查到就没有。 */
  found?: string;
  from?: string;
  go?: { open?: string; launch?: string; copy?: string };
  /** 签名的开发者和上次看时不是同一个。 */
  signer?: boolean;
}
/** 没有 `id` 的是用 Homebrew 装的命令行程序，只能更新。 */
export interface Row extends Omit<App, "id" | "running" | "find">, Partial<Pick<App, "id" | "running" | "find">> {
  update?: Update;
}
export type By = "name" | "size" | "used";
export type Which = "all" | "idle" | "newer";
export interface Wanted { which: Which; text: string; by: By; down: boolean }
/** 用户说过不用提醒的。 */
export interface Quiet { /** 应用在哪，对应不提醒的那一版。 */ skipped: Record<string, string>; ignored: string[] }
export const NOBODY: Quiet = { skipped: {}, ignored: [] };

const DAY = 86_400_000;
const IDLE = 182 * DAY;
/** 半年没开过。没有记录的不算。 */
export const idle = (app: Pick<App, "used" | "running">, now = Date.now()) => !app.running && app.used !== undefined && now - app.used > IDLE;
export const isIgnored = (row: Pick<Row, "id">, quiet: Quiet) => row.id !== undefined && quiet.ignored.includes(row.id);
export const isSkipped = (row: Pick<Row, "path" | "update">, quiet: Quiet) => row.update?.found !== undefined && quiet.skipped[row.path] === row.update.found;
export const hasNewer = (row: Row, quiet: Quiet) => row.update?.state === "newer" && !isIgnored(row, quiet) && !isSkipped(row, quiet);

/** 每个应用一行，加上能更新的命令行程序。查完以后自己更新过的，那条就不算数了。 */
export function merge(apps: App[], found: Record<string, Update>): Row[] {
  return [
    ...apps.map((a) => ({ ...a, update: found[a.path]?.version === a.version ? found[a.path] : undefined })),
    ...Object.values(found).filter((u) => u.path.startsWith("brew:")).map((u) => ({ path: u.path, name: u.name, version: u.version, update: u })),
  ];
}
export function rows(all: Row[], { which, text, by, down }: Wanted, quiet: Quiet = NOBODY): Row[] {
  const wanted = text.trim().toLowerCase();
  const value = (row: Row) => (by === "size" ? row.size : row.used);
  const order = (a: Row, b: Row) => {
    if (by === "name") return a.name.localeCompare(b.name) * (down ? -1 : 1);
    const [x, y] = [value(a), value(b)];
    // 没有数的不管怎么排都在最后
    if (x === undefined || y === undefined) return Number(x === undefined) - Number(y === undefined) || a.name.localeCompare(b.name);
    return (x - y) * (down ? -1 : 1) || a.name.localeCompare(b.name);
  };
  const fits = (row: Row) => (which === "idle" ? idle({ used: row.used, running: row.running === true }) : which === "newer" ? row.update !== undefined && !isIgnored(row, quiet) && row.update.state !== "same" : row.id !== undefined || hasNewer(row, quiet));
  return all.filter((row) => fits(row) && (row.find ?? row.name.toLowerCase()).includes(wanted)).sort(order);
}

export type Group = "newer" | "unlike" | "failed" | "none" | "skipped";
export type Entry = { row: Row } | { group: Group; count: number };
/** “有新版本”这页分几段：能更新的，比不出来的，没问成的，没有地方可查的，说过不提醒的。 */
export function grouped(shown: Row[], quiet: Quiet): Entry[] {
  const groupOf = (row: Row): Group => (row.update!.state === "newer" ? (isSkipped(row, quiet) ? "skipped" : "newer") : (row.update!.state as Group));
  return (["newer", "unlike", "failed", "none", "skipped"] as const).flatMap((group) => {
    const some = shown.filter((row) => groupOf(row) === group);
    return some.length ? [{ group, count: some.length }, ...some.map((row) => ({ row }))] : [];
  });
}
/** 一次更新全部 Homebrew 装的。 */
export function brewLine(all: Row[]): string {
  const some = (start: string) => all.flatMap(({ update }) => (update?.go?.copy?.startsWith(start) ? [update.go.copy.slice(start.length)] : []));
  const [casks, plain] = [some("brew upgrade --cask "), some("brew upgrade ").filter((name) => !name.startsWith("--cask "))];
  return [casks.length ? `brew upgrade --cask ${casks.join(" ")}` : "", plain.length ? `brew upgrade ${plain.join(" ")}` : ""].filter(Boolean).join(" && ");
}

export function ago(at: number | undefined, now = Date.now()): string {
  if (!at) return "";
  const days = Math.floor((now - at) / DAY);
  return days < 1 ? say("今天", "Today") : days < 60 ? say(`${days} 天前`, `${days} d ago`) : days < 730 ? say(`${Math.round(days / 30)} 个月前`, `${Math.round(days / 30)} mo ago`) : say(`${Math.floor(days / 365)} 年前`, `${Math.floor(days / 365)} y ago`);
}
/** 今天 9:10，或 12 月 28 日 9:10。 */
export function clockOf(at: number, now = Date.now()): string {
  const date = new Date(at);
  const time = `${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`;
  if (new Date(now).toDateString() === date.toDateString()) return say(`今天 ${time}`, `today ${time}`);
  return say(`${date.getMonth() + 1} 月 ${date.getDate()} 日 ${time}`, `${date.toLocaleDateString("en-US", { month: "short", day: "numeric" })} ${time}`);
}
