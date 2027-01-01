// 一张应用表：装了什么、占多大、多久没用；查过新版本的，把查到的并到同一行。
import { type AppUpdate, type InstalledApp, say } from "atlas-sdk";

export interface App extends InstalledApp {
  /** 还没量完、量不到的没有。 */
  size?: number;
  icon?: string;
}
export type State = AppUpdate["state"];
export interface Update extends Omit<AppUpdate, "id" | "from"> {
  /** `brew` 是 Homebrew 装的命令行程序，按它自己上次更新的清单。 */
  from?: AppUpdate["from"] | "brew";
  /** 签名的开发者和上次看时不是同一个。 */
  signer?: boolean;
}
/** 没有 `id` 的是用 Homebrew 装的命令行程序，或者 winget 里对不上哪个应用的，只能更新。 */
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

/** 不在应用列表里，只知道能更新。 */
export const isLoose = (path: string) => /^(brew|winget):/.test(path);
/** 每个应用一行，加上能更新的命令行程序。查完以后自己更新过的，那条就不算数了。 */
export function merge(apps: App[], found: Record<string, Update>): Row[] {
  return [
    ...apps.map((a) => ({ ...a, update: found[a.path]?.version === a.version ? found[a.path] : undefined })),
    ...Object.values(found).filter((u) => isLoose(u.path)).map((u) => ({ path: u.path, name: u.name, version: u.version, update: u })),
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

/** 一次更新全部 winget 查到的。只有一个就用它自己那条；几个的写法从 winget 1.4 起有，一次最多 128 个。 */
export function wingetLine(all: Row[]): string {
  const some = all.flatMap(({ update }) => update?.go?.copy ?? []).filter((line) => line.startsWith("winget upgrade --id "));
  return some.length < 2 ? (some[0] ?? "") : `winget upgrade ${some.slice(0, 128).map((line) => line.split(" ")[3]).join(" ")} --source winget`;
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
