// 外放的时候，话筒会把对方的话再听一遍。字大半一样、时间也挨着，就是同一句，只留对方那份。
import type { Who } from "./text";

/** 定下来的一句，几点到几点，毫秒。 */
export interface Heard { id: string; from: number; to: number; text: string }
const pairs = (text: string) => {
  const all = [...text.toLowerCase()].filter((c) => /[\p{L}\p{N}]/u.test(c));
  return all.slice(1).map((c, n) => all[n]! + c);
};
/** 太短的不判断，两个人都会说“好的”。 */
export function echoes(mine: string, theirs: string): boolean {
  const [a, b] = [pairs(mine), new Set(pairs(theirs))];
  return a.length >= 4 && a.filter((one) => b.has(one)).length / a.length >= 0.7;
}
export const overlap = (a: Pick<Heard, "from" | "to">, b: Pick<Heard, "from" | "to">) => a.from < b.to + 2000 && b.from < a.to + 2000;

/** 一场会一个。`keep` 是这一句留不留，`drop` 是要补着去掉的以前几句。 */
export function sifter() {
  let mine: Heard[] = [];
  let theirs: Heard[] = [];
  return (who: Who, said: Heard): { keep: boolean; drop: string[] } => {
    // 只留近一分钟的，够认回声
    [mine, theirs] = [mine, theirs].map((all) => all.filter((one) => one.to >= said.from - 60_000)) as [Heard[], Heard[]];
    const near = (one: Heard) => theirs.filter((other) => overlap(one, other)).map((other) => other.text).join("");
    if (who === "me") {
      if (echoes(said.text, near(said))) return { keep: false, drop: [] };
      mine.push(said);
      return { keep: true, drop: [] };
    }
    theirs.push(said);
    // 话筒那句先到了，补着去掉
    const drop = mine.filter((one) => overlap(one, said) && echoes(one.text, near(one))).map((one) => one.id);
    mine = mine.filter((one) => !drop.includes(one.id));
    return { keep: true, drop };
  };
}
