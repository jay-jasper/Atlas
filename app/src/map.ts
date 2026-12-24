// 小地图的摆放。岛和图标放好以后不会自己换位置。

/** 一座岛：类别，和图标的位置；空位是 `null`。 */
export interface Island {
  category: string;
  icons: (string | null)[];
}
/** 按格子排的岛，横着三格。空格子是 `null`。 */
export type AtlasMap = (Island | null)[];

export const COLUMNS = 3;
export const ICONS_PER_ISLAND = 6;

const islandAt = (map: AtlasMap, category: string) => map.findIndex((i) => i?.category === category);
const replaced = <T>(list: readonly T[], at: number, value: T) => {
  const next = list.slice();
  next[at] = value;
  return next;
};

/** 把一条命令放上地图。已经在上面就不动。 */
export function place(map: AtlasMap, category: string, command: string): AtlasMap {
  const at = islandAt(map, category);
  if (at < 0) {
    const free = map.indexOf(null);
    return replaced(map, free < 0 ? map.length : free, { category, icons: [command] });
  }
  const island = map[at]!;
  if (island.icons.includes(command)) return map;
  const free = island.icons.indexOf(null);
  return replaced(map, at, { ...island, icons: replaced(island.icons, free < 0 ? island.icons.length : free, command) });
}

/** 拿下一条命令，留一个空位。岛空了也占着格子。 */
export function remove(map: AtlasMap, command: string): AtlasMap {
  return map.map((island) =>
    island?.icons.includes(command) ? { ...island, icons: island.icons.map((i) => (i === command ? null : i)) } : island,
  );
}

/** 把一座岛挪到另一个格子；那里有岛就互换。 */
export function moveIsland(map: AtlasMap, from: number, to: number): AtlasMap {
  if (!map[from] || to < 0 || from === to) return map;
  const next = map.slice();
  while (next.length <= to) next.push(null);
  [next[from], next[to]] = [next[to]!, next[from]!];
  return next;
}

export interface Shown {
  /** 第几格。 */
  slot: number;
  category: string;
  /** 外面能看到的图标，空位是 `null`。 */
  icons: (string | null)[];
  /** 收起来的还有几个。 */
  more: number;
}

/** 要画出来的岛。空岛不画。 */
export function shown(map: AtlasMap): Shown[] {
  return map.flatMap((island, slot) => {
    if (!island?.icons.some(Boolean)) return [];
    const all = island.icons;
    const tooMany = all.length > ICONS_PER_ISLAND;
    const icons = tooMany ? all.slice(0, ICONS_PER_ISLAND - 1) : all;
    const more = tooMany ? all.slice(ICONS_PER_ISLAND - 1).filter(Boolean).length : 0;
    return [{ slot, category: island.category, icons, more }];
  });
}

/** 一格多大，图标连名字多大。画的时候和按方向键时用同一套数。 */
export const CELL = { width: 258, height: 206 };
export const TILE = 72;
const ICONS_PER_ROW = 3;

/** 能选中的一个图标；`more:` 开头的是"还有 N 个"。 */
export interface Stop {
  id: string;
  x: number;
  y: number;
}

/** 所有能选中的图标，从左到右、从上到下。 */
export function stops(map: AtlasMap): Stop[] {
  return shown(map)
    .flatMap(({ slot, category, icons, more }) => {
      const tiles = more ? [...icons, `more:${category}`] : icons;
      return tiles.flatMap((id, i) =>
        id === null
          ? []
          : [{
              id,
              x: (slot % COLUMNS) * CELL.width + (i % ICONS_PER_ROW) * TILE,
              y: Math.floor(slot / COLUMNS) * CELL.height + Math.floor(i / ICONS_PER_ROW) * TILE,
            }],
      );
    })
    .sort((a, b) => a.y - b.y || a.x - b.x);
}

export type Direction = "up" | "down" | "left" | "right";

/** 按方向键以后选中谁。还没有选中时是第一个；那个方向没有了就不动。 */
export function step(all: Stop[], current: string | null, to: Direction): string | null {
  const from = all.find((s) => s.id === current);
  if (!from) return all[0]?.id ?? null;
  let best: Stop | undefined;
  let least = Infinity;
  for (const s of all) {
    const dx = s.x - from.x;
    const dy = s.y - from.y;
    const [along, across] = to === "left" ? [-dx, dy] : to === "right" ? [dx, dy] : to === "up" ? [-dy, dx] : [dy, dx];
    if (along <= 0) continue;
    const far = along + Math.abs(across) * 3; // 先找正对着的，偏得多的靠后
    if (far < least) [best, least] = [s, far];
  }
  return best?.id ?? from.id;
}
