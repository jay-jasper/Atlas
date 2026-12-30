// 菜单栏右边的图标：边问边出，先摆上次看到的，问完再换成新的。
import { say } from "atlas-sdk";

export interface Icon {
  pid: number;
  n: number;
  titles: string[];
  find: string[];
  icon: string;
}
export interface News {
  icons?: Icon[];
  /** 问完了：哪几个应用没回答。 */
  silent?: { pid: number; name: string }[];
}
export interface Shown {
  icons: Icon[];
  silent: string[];
  done: boolean;
}
const order = (a: Icon, b: Icon) => a.titles[0]!.localeCompare(b.titles[0]!) || a.pid - b.pid || a.n - b.n;
/** 一次问话。`old` 是上次的结果，没轮到的应用先用它的。 */
export function asking(old: Icon[]) {
  const fresh: Icon[] = [];
  const answered = new Set<number>();
  return (news: News): Shown => {
    for (const icon of news.icons ?? []) (fresh.push(icon), answered.add(icon.pid));
    const quiet = new Set(news.silent?.map((one) => one.pid));
    // 没问完，或者它这次没回答：上次有就先留着
    const kept = old.filter((icon) => !answered.has(icon.pid) && (!news.silent || quiet.has(icon.pid)));
    return { icons: [...fresh, ...kept].sort(order), silent: news.silent?.map((one) => one.name) ?? [], done: news.silent !== undefined };
  };
}
export const quietLine = (names: string[]) =>
  !names.length ? undefined
  : names.length > 2 ? say(`有 ${names.length} 个应用没反应，先跳过了`, `${names.length} apps didn’t respond and were skipped`)
  : say(`${names.join("、")}没反应，先跳过了`, `${names.join(" and ")} didn’t respond and ${names.length > 1 ? "were" : "was"} skipped`);
