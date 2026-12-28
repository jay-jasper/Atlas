// 随机密码。每个字符都用系统的随机数，不偏。
const SETS = { lower: "abcdefghijklmnopqrstuvwxyz", upper: "ABCDEFGHIJKLMNOPQRSTUVWXYZ", digit: "0123456789", symbol: "!@#$%^&*-_=+?" };
/** 容易看错的。 */
const CONFUSING = /[0O1lI|]/g;

/** 0 到 `below` 之间的一个整数。超出整倍数的重抽，才不偏。 */
export function randomBelow(below: number): number {
  const limit = Math.floor(2 ** 32 / below) * below;
  for (;;) {
    const [n] = crypto.getRandomValues(new Uint32Array(1)) as unknown as [number];
    if (n < limit) return n % below;
  }
}
const pick = (from: string | string[]) => from[randomBelow(from.length)]!;

export interface Rules {
  length: number;
  symbols: boolean;
  /** 去掉容易看错的。 */
  clear: boolean;
}
export const LEAST = 6, MOST = 128;
const setsOf = ({ symbols, clear }: Rules) =>
  [SETS.lower, SETS.upper, SETS.digit, ...(symbols ? [SETS.symbol] : [])].map((set) => (clear ? set.replace(CONFUSING, "") : set));
export const lengthOf = (rules: Rules) => Math.min(MOST, Math.max(LEAST, Math.round(rules.length) || 20));

/** 每类字符至少一个。整串重抽，不是硬塞进去，所以不会变弱。 */
export function password(rules: Rules): string {
  const sets = setsOf(rules);
  const all = sets.join("");
  for (;;) {
    const made = Array.from({ length: lengthOf(rules) }, () => pick(all)).join("");
    if (sets.every((set) => [...made].some((c) => set.includes(c)))) return made;
  }
}
/** 只有数字，例如锁屏密码。 */
export const pin = (length: number) => Array.from({ length }, () => pick(SETS.digit)).join("");

const C = "bcdfghjklmnprstvz", V = "aeiou";
/** 能念出来的词，每个大约 14 比特。 */
export const phrase = (words: number) => Array.from({ length: words }, () => pick([...C]) + pick([...V]) + pick([...C]) + pick([...V]) + pick([..."nrlstk"])).join("-");
export const phraseBits = (words: number) => Math.floor(words * Math.log2(C.length * V.length * C.length * V.length * 6));
export const passwordBits = (rules: Rules) => Math.floor(lengthOf(rules) * Math.log2(setsOf(rules).join("").length));
