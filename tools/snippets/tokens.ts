// 输入框里不露变量的代码：`{date}` 写成 ⟦日期⟧，存的还是代码。输入框不能给一段字单独画样子，所以用一对少见的括号圈起来。
import { say } from "atlas-sdk";
import { type Holder, split, written } from "./fill";

/** 名字对应哪段代码。编辑页开着就一直留着，删掉又撤销回来的才认得。 */
export type Names = Map<string, string>;
const MARKED = /⟦([^⟦⟧\n]*)⟧/g;
const LOOSE = /[⟦⟧]/g;
/** 内容里本来就有这种括号，换了会分不清，就照原样显示。 */
const literal = (body: string) => /[⟦⟧]/.test(body);

const UNITS: Record<string, [zh: string, one: string]> = { m: ["分钟", "minute"], h: ["小时", "hour"], d: ["天", "day"], M: ["个月", "month"], y: ["年", "year"] };
function whenOf(offset: string): string {
  const [, sign, count, unit] = /^([+-])(\d+)([mhdMy])$/.exec(offset.trim()) ?? [];
  if (!unit) return offset;
  const [zh, one] = UNITS[unit]!;
  const many = `${count} ${one}${count === "1" ? "" : "s"}`;
  return sign === "+" ? say(`${count} ${zh}后`, `in ${many}`) : say(`${count} ${zh}前`, `${many} ago`);
}
function plainName({ name, args }: Pick<Holder, "name" | "args">): string {
  const offset = args.offset?.trim();
  if (name === "date" && offset === "+1d") return say("明天", "Tomorrow");
  if (name === "date" && offset === "-1d") return say("昨天", "Yesterday");
  const what = {
    date: () => say("日期", "Date"), time: () => say("时间", "Time"), datetime: () => say("日期和时间", "Date and time"), day: () => say("星期几", "Weekday"),
    clipboard: () => say("剪贴板", "Clipboard"), cursor: () => say("光标", "Cursor"), uuid: () => say("随机编号", "Random ID"),
    argument: () => args.name || say("填写字段", "Field"), snippet: () => (args.name ? say(`片段 ${args.name}`, `Snippet ${args.name}`) : say("另一个片段", "Another snippet")),
  }[name]!();
  return (offset ? say(`${whenOf(offset)}的${what}`, `${what} ${whenOf(offset)}`) : what).replace(/[⟦⟧\n]/g, " ");
}

/** 给一段代码起名字。名字已经是别的代码的，后面加个数。 */
export function nameOf(code: string, names: Names): string {
  for (const [name, one] of names) if (one === code) return name;
  const [holder] = split(code);
  const base = typeof holder === "object" ? plainName(holder) : code;
  let name = base;
  for (let n = 2; names.has(name); n++) name = `${base} ${n}`;
  names.set(name, code);
  return name;
}

export const toShown = (body: string, names: Names = new Map()): string =>
  literal(body) ? body : split(body).map((part) => (typeof part === "string" ? part : `⟦${nameOf(part.all, names)}⟧`)).join("");

/** 从别处贴来的名字：和自带的同名就是它，别的当成要填的。 */
const guess = (name: string) => {
  const own = ["{date}", "{time}", "{datetime}", "{day}", '{date offset="+1d"}', '{date offset="-1d"}', "{clipboard}", "{cursor}", "{uuid}"];
  return own.find((code) => plainName(split(code)[0] as Holder) === name) ?? written({ name: "argument", args: { name }, changes: [] });
};
export const toBody = (shown: string, names: Names): string => shown.replace(MARKED, (_, name: string) => names.get(name) ?? guess(name)).replace(LOOSE, "");

export interface Mark {
  start: number;
  end: number;
  name: string;
}
export const marks = (shown: string): Mark[] => [...shown.matchAll(MARKED)].map((m) => ({ start: m.index, end: m.index + m[0].length, name: m[1]! }));

/**
 * 用户把 `body` 显示出来的字改成了 `after`。小块要么整个在，要么整个不在：删掉一边括号就整块去掉。
 * 在“要填的”里面改字是给它改名，在别的里面打字不算数。`caret` 是改完光标该在哪。
 */
export function edit(stored: string, after: string, names: Names): { body: string; shown: string; caret: number } {
  if (literal(stored)) return { body: after, shown: toShown(after, names), caret: after.length };
  const before = toShown(stored, names);
  let from = 0;
  while (from < before.length && from < after.length && before[from] === after[from]) from++;
  let tail = 0;
  while (tail < before.length - from && tail < after.length - from && before.at(-1 - tail) === after.at(-1 - tail)) tail++;
  let to = before.length - tail;
  let put = after.slice(from, after.length - tail);
  // 只加或者只删时，前后有一样的字就有好几种算法，挑不碰坏小块的那种
  const cuts = () => marks(before).some(({ start, end }) => from < end && to > start && !(from <= start && to >= end));
  if (from === to || !put) {
    const kept = { from, to, put };
    while (cuts() && from > 0 && before[from - 1] === (put || before.slice(from, to)).at(-1)) {
      if (put) put = put.at(-1) + put.slice(0, -1);
      from--;
      to--;
    }
    if (cuts()) ({ from, to, put } = kept);
  }
  for (const { start, end, name } of marks(before)) {
    if (from >= end || to <= start || (from <= start && to >= end)) continue;
    const inside = from > start && to < end;
    const holder = split(names.get(name) ?? "")[0];
    if (inside && typeof holder === "object" && holder.name === "argument" && !/[⟦⟧\n]/.test(put)) {
      const next = before.slice(start + 1, from) + put + before.slice(to, end - 1);
      const code = written({ ...holder, args: { ...holder.args, name: next } });
      const label = next ? nameOf(code, names) : (names.set("", code), "");
      const shown = `${before.slice(0, start)}⟦${label}⟧${before.slice(end)}`;
      return { body: toBody(shown, names), shown, caret: start + 1 + (label === next ? from - start - 1 + put.length : label.length) };
    }
    if (inside && from === to) return { body: stored, shown: before, caret: end };
    from = Math.min(from, start);
    to = Math.max(to, end);
  }
  const body = toBody(before.slice(0, from) + put + before.slice(to), names);
  const shown = toShown(body, names);
  return { body, shown, caret: Math.max(0, shown.length - (before.length - to)) };
}

const BLANK = /\{\{\s*([^{}\n]{1,30}?)\s*\}\}|(?<![\w\])!\\])\[([^[\](){}\n]{2,20})\](?![(:[])/g;
/** 别的软件的写法：`{{名字}}` 和 `[名字]`，多半是要填的。 */
export const blanks = (body: string): string[] =>
  [...new Set(split(body).flatMap((part) => (typeof part === "string" ? [...part.matchAll(BLANK)].filter((m) => /\p{L}/u.test(m[0])).map((m) => m[0]) : [])))];
export const adopt = (body: string): string =>
  split(body).map((part) => (typeof part === "string" ? part.replace(BLANK, (all, curly?: string, square?: string) => (/\p{L}/u.test(all) ? written({ name: "argument", args: { name: (curly ?? square)!.trim() }, changes: [] }) : all)) : part.all)).join("");
