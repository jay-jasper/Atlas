// 按天记每个应用用了多少网。
export interface Use {
  app: string;
  down: number;
  up: number;
}
const two = (n: number) => String(n).padStart(2, "0");
export const dayOf = (at: Date) => `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
/** 这个月从哪天算起；`start` 号还没到，就是上个月的。没有那一天的月份从最后一天算。 */
export function monthStart(at: Date, start: number): string {
  const day = Math.min(28, Math.max(1, Math.round(start) || 1));
  return dayOf(at.getDate() >= day ? new Date(at.getFullYear(), at.getMonth(), day) : new Date(at.getFullYear(), at.getMonth() - 1, day));
}
export function add(into: Map<string, Use>, rows: [string, number, number][]): Map<string, Use> {
  const next = new Map(into);
  for (const [app, down, up] of rows) {
    const old = next.get(app);
    next.set(app, { app, down: (old?.down ?? 0) + down, up: (old?.up ?? 0) + up });
  }
  return next;
}
