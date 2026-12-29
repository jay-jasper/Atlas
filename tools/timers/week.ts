// 专注了多久，按天、按一件事加起来。不碰数据库，好测。
export interface Session {
  /** 什么时候做完的。 */
  at: number;
  /** 真的专注了多久。 */
  spent: number;
  goal: string;
  /** 走到了点，不是半路停的。 */
  full: boolean;
}
export const dayOf = (at: number) => new Date(at).setHours(0, 0, 0, 0);
/** 那天所在那周的周一；`by` 是往后几周。 */
export function monday(at: number, by = 0): number {
  const d = new Date(dayOf(at));
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + by * 7);
  return d.getTime();
}
/** 从周一起七天，每天多久。 */
export const week = (all: Session[], start: number) =>
  Array.from({ length: 7 }, (_, i) => {
    const day = new Date(start).setDate(new Date(start).getDate() + i);
    return { day, spent: sum(all.filter((s) => dayOf(s.at) === day)) };
  });
export const sum = (all: { spent: number }[]) => all.reduce((ms, s) => ms + s.spent, 0);
/** 那天做的几件事，久的在前；没写做什么的排最后。 */
export function goals(all: Session[], day: number): { goal: string; spent: number }[] {
  const found = new Map<string, number>();
  for (const s of all) if (dayOf(s.at) === day) found.set(s.goal, (found.get(s.goal) ?? 0) + s.spent);
  return [...found].map(([goal, spent]) => ({ goal, spent })).sort((a, b) => Number(!a.goal) - Number(!b.goal) || b.spent - a.spent);
}
