/** 同一个键有好几条的，系统自己的也算。 */
export function clashing<T extends { keys: string }>(all: T[]): T[] {
  const count = new Map<string, number>();
  for (const item of all) count.set(item.keys, (count.get(item.keys) ?? 0) + 1);
  return all.filter((item) => count.get(item.keys)! > 1);
}
