// 文本对比：先按行，改动的行再按字词。用 Myers 的办法，差得太多时退回粗的。
export interface Edit<T> {
  kind: "same" | "gone" | "new";
  item: T;
}
/** 最多走多少步；差得比这还多，中间就整段算改掉。 */
const STEPS = 1000;

export function compare<T>(a: T[], b: T[], same: (x: T, y: T) => boolean): Edit<T>[] {
  let head = 0;
  while (head < a.length && head < b.length && same(a[head]!, b[head]!)) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && same(a.at(-1 - tail)!, b.at(-1 - tail)!)) tail++;
  const [x, y] = [a.slice(head, a.length - tail), b.slice(head, b.length - tail)];
  return [
    ...b.slice(0, head).map((item): Edit<T> => ({ kind: "same", item })),
    ...middle(x, y, same),
    ...(tail ? b.slice(-tail) : []).map((item): Edit<T> => ({ kind: "same", item })),
  ];
}

function middle<T>(a: T[], b: T[], same: (x: T, y: T) => boolean): Edit<T>[] {
  const all = (): Edit<T>[] => [...a.map((item): Edit<T> => ({ kind: "gone", item })), ...b.map((item): Edit<T> => ({ kind: "new", item }))];
  if (!a.length || !b.length) return all();
  const most = Math.min(a.length + b.length, STEPS);
  // `v[k + zero]`：在第 k 条斜线上走到了 a 的第几个
  const zero = most + 1;
  const v = new Int32Array(most * 2 + 3);
  const trail: Int32Array[] = [];
  for (let d = 0; d <= most; d++) {
    trail.push(v.slice(zero - d - 1, zero + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let i = k === -d || (k !== d && v[zero + k - 1]! < v[zero + k + 1]!) ? v[zero + k + 1]! : v[zero + k - 1]! + 1;
      while (i < a.length && i - k < b.length && same(a[i]!, b[i - k]!)) i++;
      v[zero + k] = i;
      if (i >= a.length && i - k >= b.length) return walk(a, b, trail);
    }
  }
  return all();
}

function walk<T>(a: T[], b: T[], trail: Int32Array[]): Edit<T>[] {
  const out: Edit<T>[] = [];
  let [i, j] = [a.length, b.length];
  for (let d = trail.length - 1; d >= 0; d--) {
    const at = (k: number) => trail[d]![k + d + 1]!;
    const k = i - j;
    const from = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const [x, y] = d ? [at(from), at(from) - from] : [0, 0];
    while (i > x && j > y) out.push({ kind: "same", item: b[--j]! }), i--;
    if (d) out.push(i > x ? { kind: "gone", item: a[--i]! } : { kind: "new", item: b[--j]! });
  }
  return out.reverse();
}

export interface Line {
  kind: Edit<string>["kind"];
  text: string;
  /** 改动的行里，哪几段不一样。 */
  parts?: { text: string; changed: boolean }[];
}
/** 汉字一个个比，英文一个词一个词比。 */
const tokens = (line: string) => line.match(/[A-Za-z0-9_]+|\s+|./gsu) ?? [];
const tidy = (line: string) => line.replace(/\s+/g, " ").trim();

export function compareText(a: string, b: string, ignoreSpace: boolean): Line[] {
  const lines = (text: string) => (text ? text.split(/\r\n|\r|\n/) : []);
  const edits = compare(lines(a), lines(b), (x, y) => (ignoreSpace ? tidy(x) === tidy(y) : x === y));
  const out: Line[] = [];
  for (let i = 0; i < edits.length; ) {
    if (edits[i]!.kind === "same") {
      out.push({ kind: "same", text: edits[i++]!.item });
      continue;
    }
    const gone: string[] = [], fresh: string[] = [];
    for (; i < edits.length && edits[i]!.kind !== "same"; i++) (edits[i]!.kind === "gone" ? gone : fresh).push(edits[i]!.item);
    // 上下对得上的一对，再细比
    const pairs = gone.map((line, n) => (fresh[n] === undefined ? null : compare(tokens(line), tokens(fresh[n]), (x, y) => x === y)));
    const part = (n: number, kind: "gone" | "new"): Line["parts"] => {
      const pair = pairs[n];
      // 几乎全改了就不细标，满屏的色块反而看不清
      if (!pair || pair.filter((e) => e.kind === "same" && e.item.trim()).length * 3 < pair.length) return undefined;
      return pair.filter((e) => e.kind === "same" || e.kind === kind).map((e) => ({ text: e.item, changed: e.kind !== "same" }));
    };
    gone.forEach((text, n) => out.push({ kind: "gone", text, parts: part(n, "gone") }));
    fresh.forEach((text, n) => out.push({ kind: "new", text, parts: part(n, "new") }));
  }
  return out;
}
