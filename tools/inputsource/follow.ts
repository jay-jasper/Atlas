// 换应用时换成哪个输入法，和分清是谁换的。只算，不碰系统，好测。时间是毫秒。
export interface Options {
  on: boolean;
  /** 固定用哪个。 */
  rules: Record<string, string>;
  /** 每个应用上次用的。 */
  last: Record<string, string>;
  remember: boolean;
  /** 没有规则的应用用哪个；空的是不管。 */
  other: string;
  hint: boolean;
}
/** 这个应用该用哪个；空的是不管。 */
export const wanted = (options: Options, app: string) => options.rules[app] ?? (options.remember ? options.last[app] : undefined) ?? options.other;

const SOON = 600;
const REST = 300_000;
/** 分清是用户按的，还是别的程序在跟我们抢。 */
export function referee() {
  let ours = { id: "", at: -Infinity };
  let fights: number[] = [];
  let quiet = -Infinity;
  return {
    /** 抢不过，先停一会儿。 */
    resting: (now: number) => now < quiet,
    changing(id: string, now: number) { ours = { id, at: now }; },
    /** 输入法换了：`ours` 是我们换的，`user` 是用户换的，`fight` 是连着三次刚换完就被换走。 */
    heard(id: string, now: number): "ours" | "user" | "fight" {
      if (now - ours.at >= SOON) return "user";
      if (id === ours.id) return "ours";
      fights = [...fights.filter((at) => now - at < 10_000), now];
      if (fights.length < 3) return "ours";
      [fights, quiet] = [[], now + REST];
      return "fight";
    },
  };
}
