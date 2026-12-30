// 首页怎么摆。三种风格各记各的摆法：有哪些卡片、哪些命令、按什么顺序。放好以后不会自己换位置。
export const STYLES = ["panel", "icons", "list"] as const;
export type Style = (typeof STYLES)[number];

/** 命令画成什么样：几列，多高，图标多大。 */
export const LOOK: Record<Style, { columns: number; height: number; badge: number }> = {
  panel: { columns: 8, height: 84, badge: 42 },
  icons: { columns: 8, height: 96, badge: 52 },
  list: { columns: 1, height: 40, badge: 28 },
};

export interface Card {
  tool: string;
  /** 占一整行，还是半行。 */
  wide: boolean;
}
export interface Layout {
  /** 摆过的工具。拿下来的，重启以后不会又自己回来。 */
  known: string[];
  cards: Card[];
  /** 命令，写全名。没装的工具不画，位置留着。 */
  icons: string[];
}
export interface Home {
  style: Style;
  layouts: Partial<Record<Style, Layout>>;
  /** 不想让人看到内容的卡片。 */
  hidden: string[];
}
export const EMPTY: Home = { style: "panel", layouts: {}, hidden: [] };
const BLANK: Layout = { known: [], cards: [], icons: [] };
export const layoutOf = (home: Home) => home.layouts[home.style] ?? BLANK;

const toggled = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
const change = (home: Home, part: Partial<Layout>): Home => ({ ...home, layouts: { ...home.layouts, [home.style]: { ...layoutOf(home), ...part } } });

export interface Newcomer {
  id: string;
  widget: boolean;
  /** 有卡片时，下面放的命令。 */
  icons: string[];
  /** 没有卡片的风格里放的命令。 */
  starters: string[];
}

/** 在现在的风格里第一次见到一个工具：放上它默认的东西。 */
export function settle(home: Home, tool: Newcomer): Home {
  const { known, cards, icons } = layoutOf(home);
  if (known.includes(tool.id)) return home;
  const withCard = home.style === "panel" && tool.widget;
  const added = home.style === "panel" ? tool.icons : tool.starters;
  return change(home, {
    known: [...known, tool.id],
    cards: withCard ? [...cards, { tool: tool.id, wide: false }] : cards,
    icons: [...icons, ...added.filter((id) => !icons.includes(id))],
  });
}

/** 这种风格从头摆。接着要给每个工具 `settle` 一遍。 */
export const reset = (home: Home): Home => change(home, BLANK);
export const toggleIcon = (home: Home, id: string): Home => change(home, { icons: toggled(layoutOf(home).icons, id) });
export const toggleHidden = (home: Home, tool: string): Home => ({ ...home, hidden: toggled(home.hidden, tool) });
export const setCard = (home: Home, tool: string, on: boolean): Home => {
  const rest = layoutOf(home).cards.filter((card) => card.tool !== tool);
  return change(home, { cards: on ? [...rest, { tool, wide: false }] : rest });
};
export const widen = (home: Home, tool: string): Home =>
  change(home, { cards: layoutOf(home).cards.map((card) => (card.tool === tool ? { ...card, wide: !card.wide } : card)) });

/** 把一个挪到现在看得见的第几个。看不见的（没装、停用的）排到后面。 */
function moved<T>(all: T[], one: T, to: number, visible: T[]): T[] {
  const next = visible.filter((x) => x !== one);
  next.splice(Math.min(Math.max(to, 0), next.length), 0, one);
  return [...next, ...all.filter((x) => !visible.includes(x))];
}
export const moveIcon = (home: Home, id: string, to: number, visible: string[]): Home => change(home, { icons: moved(layoutOf(home).icons, id, to, visible) });
export function moveCard(home: Home, tool: string, to: number, visible: string[]): Home {
  const { cards } = layoutOf(home);
  const order = moved(cards.map((card) => card.tool), tool, to, visible);
  return change(home, { cards: order.map((id) => cards.find((card) => card.tool === id)!) });
}

/** 一张卡片里能选中的：几行内容，或者几条命令。 */
export interface CardShape extends Card {
  /** 内容由工具给的，不管现在有没有。 */
  list: boolean;
  items: string[];
}
export interface Box {
  tool: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** 命令一行放几条。 */
  across: number;
}
export const SIZE = { width: 772, gap: 12, head: 32, row: 38, rows: 5, thumb: 88, foot: 8 };

/** 一张卡片多高：列表固定几行，命令按个数排。 */
export const cardHeight = (list: boolean, items: number, across: number) => SIZE.head + (list ? SIZE.rows * SIZE.row : Math.ceil(items / across) * SIZE.thumb) + SIZE.foot;
/** 卡片放在哪。半行的两张拼一排；旁边没有的，自己占满。 */
export function arrange(cards: CardShape[]): { boxes: Box[]; height: number } {
  const boxes: Box[] = [];
  let y = 0;
  for (let i = 0; i < cards.length; ) {
    const pair = !cards[i]!.wide && cards[i + 1]?.wide === false;
    const line = cards.slice(i, i + (pair ? 2 : 1));
    const width = pair ? (SIZE.width - SIZE.gap) / 2 : SIZE.width;
    const across = pair ? 4 : 8;
    const height = Math.max(...line.map((card) => cardHeight(card.list, card.items.length, across)));
    line.forEach((card, at) => boxes.push({ tool: card.tool, x: at * (width + SIZE.gap), y, width, height, across }));
    y += height + SIZE.gap;
    i += line.length;
  }
  return { boxes, height: y };
}

/** 拖完一张卡片，松手的地方离哪张最近，就排到那里。 */
export function dropAt(boxes: Box[], tool: string, by: { x: number; y: number }): number {
  const from = boxes.find((box) => box.tool === tool);
  if (!from) return 0;
  const away = (box: Box) => Math.hypot(box.x + box.width / 2 - from.x - from.width / 2 - by.x, box.y + box.height / 2 - from.y - from.height / 2 - by.y);
  return boxes.reduce((best, box, i) => (away(box) < away(boxes[best]!) ? i : best), 0);
}

export const keyOf = {
  row: (tool: string, id: string) => `row ${tool} ${id}`,
  command: (tool: string, id: string) => `command ${tool} ${id}`,
  icon: (id: string) => `icon ${id}`,
  all: "all",
};
export type Target = { kind: "row" | "command"; tool: string; id: string } | { kind: "icon"; id: string } | { kind: "all" };
export function targetOf(key: string): Target {
  const [kind, first = "", ...rest] = key.split(" "); // 应用的位置里会有空格
  if (kind === "row" || kind === "command") return { kind, tool: first, id: rest.join(" ") };
  return kind === "icon" ? { kind, id: [first, ...rest].join(" ") } : { kind: "all" };
}

/** 能选中的一处的正中间。画的时候和按方向键时用同一套数。 */
export interface Stop {
  key: string;
  x: number;
  y: number;
  /** 下面那一片里的，不在卡片里。 */
  below?: true;
}

/** 首页所有能选中的，从上到下、从左到右。 */
export function stops(style: Style, cards: CardShape[], icons: string[]): Stop[] {
  const { boxes, height: top } = arrange(cards);
  const { columns, height } = LOOK[style];
  const inCards = boxes.flatMap((box, at) => {
    const { list, items } = cards[at]!;
    const width = box.width / box.across;
    return items.map((id, i): Stop =>
      list
        ? { key: keyOf.row(box.tool, id), x: box.x + box.width / 2, y: box.y + SIZE.head + (i + 0.5) * SIZE.row }
        : { key: keyOf.command(box.tool, id), x: box.x + ((i % box.across) + 0.5) * width, y: box.y + SIZE.head + (Math.floor(i / box.across) + 0.5) * SIZE.thumb },
    );
  });
  const below = [...icons.map(keyOf.icon), keyOf.all].map((key, i): Stop => ({
    key, x: ((i % columns) + 0.5) * (SIZE.width / columns), y: top + (Math.floor(i / columns) + 0.5) * height, below: true,
  }));
  return [...inCards.sort((a, b) => a.y - b.y || a.x - b.x), ...below];
}

export type Direction = "up" | "down" | "left" | "right";

/** 按方向键以后选中谁。还没有选中时是第一个；那个方向没有了就不动。 */
export function step(all: Stop[], current: string | null, to: Direction): string | null {
  const from = all.find((s) => s.key === current);
  if (!from) return all[0]?.key ?? null;
  const sideways = to === "left" || to === "right";
  let best: Stop | undefined;
  let least = Infinity;
  for (const s of all) {
    const dx = s.x - from.x;
    const dy = s.y - from.y;
    const [along, aside] = to === "left" ? [-dx, dy] : to === "right" ? [dx, dy] : to === "up" ? [-dy, dx] : [dy, dx];
    // 左右走时不离开这一排：图标只在同一行里走，卡片只到旁边的卡片
    if (along <= 0 || (sideways && Math.abs(dy) > (s.below || from.below ? 0 : SIZE.head + SIZE.rows * SIZE.row))) continue;
    const far = along + Math.abs(aside) * (sideways ? 3 : 2); // 先找正对着的，偏得多的靠后
    if (far < least) [best, least] = [s, far];
  }
  return best?.key ?? from.key;
}
