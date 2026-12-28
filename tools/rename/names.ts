// 新名字怎么来。只算，不碰文件。
export interface Rule {
  find: string;
  regex: boolean;
  /** 换成什么。能写 {名字} {序号} {日期}，英文是 {name} {n} {date}。 */
  to: string;
  letters: "same" | "upper" | "lower" | "title";
  start: number;
  /** 扩展名也一起改。 */
  whole: boolean;
}
export interface Item {
  path: string;
  /** 拍摄或创建的日期，`2026-12-25`。 */
  date: string;
}
export interface Renamed {
  path: string;
  name: string;
  problem?: "same" | "taken" | "bad" | "long";
}
const nameOf = (path: string) => path.split("/").at(-1)!;
const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/"));
/** 隐藏文件开头的点不是扩展名。 */
export function split(name: string): [string, string] {
  const dot = name.lastIndexOf(".");
  return dot > 0 && /^\.[\p{L}\p{N}]{1,10}$/u.test(name.slice(dot)) ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
}
/** 写错的正则直接抛错，内容给用户看。 */
export function rename(items: Item[], rule: Rule): Renamed[] {
  const pattern = rule.find ? new RegExp(rule.regex ? rule.find : rule.find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gu") : null;
  const width = String(rule.start + items.length - 1).length;
  const next = items.map((item, i): Renamed => {
    const old = nameOf(item.path);
    const [base, ext] = rule.whole ? [old, ""] : split(old);
    const fill = (text: string) =>
      text.replace(/\{(?:(名字|name)|(序号|n)|(日期|date))\}/g, (_, name, n) => (name ? base : n ? String(rule.start + i).padStart(width, "0") : item.date));
    let name = base;
    if (pattern) {
      const to = fill(rule.to);
      name = rule.regex ? base.replace(pattern, to) : base.replace(pattern, () => to);
    } else if (rule.to) name = fill(rule.to);
    if (rule.letters === "upper") name = name.toUpperCase();
    if (rule.letters === "lower") name = name.toLowerCase();
    if (rule.letters === "title") name = name.toLowerCase().replace(/(^|[^\p{L}\p{N}'’])(\p{L})/gu, (_, before: string, letter: string) => before + letter.toUpperCase());
    name = name.trim() + ext;
    const bad = !name || name === ext || /[/:\0]/.test(name) || name.startsWith(".") !== old.startsWith(".");
    return { path: item.path, name, problem: bad ? "bad" : new TextEncoder().encode(name).length > 255 ? "long" : name === old ? "same" : undefined };
  });
  // Mac 默认不分大小写，也不分两种写法的重音
  const key = (one: Renamed) => `${folderOf(one.path)}/${one.name}`.normalize("NFD").toLowerCase();
  const seen = new Map<string, number>();
  for (const one of next) seen.set(key(one), (seen.get(key(one)) ?? 0) + 1);
  return next.map((one) => (seen.get(key(one))! > 1 ? { ...one, problem: "taken" } : one));
}
