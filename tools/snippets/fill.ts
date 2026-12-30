// 片段里的变量。写法和 Raycast 一样，例如 `{date format="yyyy-MM-dd" offset="+1d"}`。

/** 光标的位置，先占一个用不到的字符。 */
const CURSOR = "\ue000";

export interface Argument {
  name: string;
  /** `many` 是能选几样，写成 `type="many"`。 */
  type: "line" | "lines" | "date" | "options" | "many";
  default?: string;
  options: string[];
}

export interface Around {
  now: Date;
  chinese: boolean;
  clipboard: string;
  uuid: () => string;
  /** 按名字找另一个片段的内容。 */
  snippet: (name: string) => string | undefined;
  /** 填好的表，用名字找。 */
  values: Record<string, string>;
  /** 变量的值放进 Markdown 时要保护起来。 */
  protect?: (value: string) => string;
}

const HOLDER = /\{([a-z-]+)((?:\s+[a-z]+=(?:"[^"]*"|[^\s"|}]+))*)\s*((?:\|\s*[a-z-]+\s*)*)\}/g;
const FOREIGN = ["selection", "calculator", "browser-tab"];
const DATES = ["date", "time", "datetime", "day"];
const KNOWN = [...DATES, "clipboard", "cursor", "uuid", "argument", "snippet"];

export interface Holder {
  all: string;
  name: string;
  args: Record<string, string>;
  changes: string[];
}

function read(all: string, name: string, args: string, changes: string): Holder {
  const found: Record<string, string> = {};
  for (const [, key, quoted, bare] of args.matchAll(/([a-z]+)=(?:"([^"]*)"|([^\s"|}]+))/g)) found[key!] = quoted ?? bare ?? "";
  return { all, name, args: found, changes: changes.split("|").map((c) => c.trim()).filter(Boolean) };
}
const holders = (text: string) => [...text.matchAll(HOLDER)].map((m) => read(m[0], m[1]!, m[2]!, m[3]!));
/** 切成一段段：普通文字，和能用的变量。认不出来的变量算普通文字。 */
export function split(text: string): (string | Holder)[] {
  const odd = new Set(strangers(text));
  const parts: (string | Holder)[] = [];
  let last = 0;
  for (const m of text.matchAll(HOLDER)) {
    const holder = read(m[0], m[1]!, m[2]!, m[3]!);
    if (odd.has(holder.all) || !KNOWN.includes(holder.name)) continue;
    parts.push(text.slice(last, m.index), holder);
    last = m.index + m[0].length;
  }
  return [...parts, text.slice(last)].filter((part) => part !== "");
}
/** 写回代码。引号没法转义，换成弯的。 */
export const written = ({ name, args, changes }: Pick<Holder, "name" | "args" | "changes">) =>
  `{${[name, ...Object.entries(args).map(([key, value]) => `${key}="${value.replaceAll('"', "”")}"`)].join(" ")}${changes.map((one) => ` | ${one}`).join("")}}`;

const CHANGES: Record<string, (value: string) => string> = {
  uppercase: (v) => v.toUpperCase(),
  lowercase: (v) => v.toLowerCase(),
  trim: (v) => v.trim(),
  "percent-encode": encodeURIComponent,
  "json-stringify": (v) => JSON.stringify(v),
  raw: (v) => v,
};

/** 认不出来的变量。它们会原样留在文字里。 */
export function strangers(text: string): string[] {
  const odd = holders(text).filter(({ name, args, changes }) => {
    if (FOREIGN.includes(name)) return true;
    const known = KNOWN.includes(name);
    if (!known) return false; // 不像变量，多半就是一段代码
    return "locale" in args || (name === "clipboard" && "offset" in args) || !shift(new Date(0), args.offset ?? "") || changes.some((c) => !CHANGES[c]);
  });
  return [...new Set(odd.map((h) => h.all))];
}

/** 展开前要填的表。同名的只填一次。 */
export function argumentsOf(text: string): Argument[] {
  const found = new Map<string, Argument>();
  let n = 0;
  for (const { name, args } of holders(text)) {
    if (name !== "argument") continue;
    const key = args.name || `#${++n}`;
    const options = (args.options ?? "").split(",").map((o) => o.trim()).filter(Boolean);
    const type = options.length ? (args.type === "many" ? "many" : "options") : args.type === "date" ? "date" : args.type === "multiline" ? "lines" : "line";
    if (!found.has(key)) found.set(key, { name: key, type, options, default: args.default });
  }
  return [...found.values()];
}

/** 把另外的片段放进来。套成圈时抛错。 */
export function nest(text: string, find: (name: string) => string | undefined, inside: string[] = []): string {
  return text.replace(HOLDER, (all, name: string, args: string, changes: string) => {
    if (name !== "snippet") return all;
    const wanted = read(all, name, args, changes).args.name ?? "";
    if (inside.includes(wanted)) throw new Error(`loop:${[...inside, wanted].join(" › ")}`);
    const found = find(wanted);
    if (found === undefined) return all;
    // 光标只能停在最外面那一处
    return nest(found, find, [...inside, wanted]).replaceAll("{cursor}", "");
  });
}

/** 加减一段时间，例如 `+1d -2h`。写错了是 `null`。 */
function shift(from: Date, offset: string): Date | null {
  const at = new Date(from);
  for (const part of offset.split(/\s+/).filter(Boolean)) {
    const [, sign, count, unit] = /^([+-])(\d+)([mhdMy])$/.exec(part) ?? [];
    if (!unit) return null;
    const n = Number(count) * (sign === "-" ? -1 : 1);
    if (unit === "m") at.setMinutes(at.getMinutes() + n);
    else if (unit === "h") at.setHours(at.getHours() + n);
    else if (unit === "d") at.setDate(at.getDate() + n);
    else {
      // 1 月 31 日加一个月是 2 月的最后一天
      const day = at.getDate();
      at.setDate(1);
      if (unit === "M") at.setMonth(at.getMonth() + n);
      else at.setFullYear(at.getFullYear() + n);
      at.setDate(Math.min(day, new Date(at.getFullYear(), at.getMonth() + 1, 0).getDate()));
    }
  }
  return at;
}

const WEEK = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = "日一二三四五六";
const pad = (n: number, width: number) => String(n).padStart(width, "0");

/** 系统通用的日期写法，例如 `yyyy-MM-dd HH:mm`；单引号里的原样留着。 */
export function format(at: Date, pattern: string, chinese: boolean): string {
  return pattern.replace(/''|'((?:[^']|'')*)'|([a-zA-Z])\2*/g, (all, quoted: string | undefined, letter: string | undefined) => {
    if (all === "''") return "'";
    if (!letter) return (quoted ?? "").replaceAll("''", "'");
    const n = all.length;
    const [month, week, hour] = [at.getMonth(), at.getDay(), at.getHours()];
    const zone = -at.getTimezoneOffset();
    switch (letter) {
      case "y": return n === 2 ? pad(at.getFullYear() % 100, 2) : pad(at.getFullYear(), n);
      case "M": case "L": return n < 3 ? pad(month + 1, n) : chinese ? `${month + 1}月` : n === 3 ? MONTHS[month]!.slice(0, 3) : MONTHS[month]!;
      case "d": return pad(at.getDate(), n);
      case "E": case "c": return chinese ? `${n > 3 ? "星期" : "周"}${DAYS[week]}` : n > 3 ? WEEK[week]! : WEEK[week]!.slice(0, 3);
      case "H": return pad(hour, n);
      case "h": return pad(hour % 12 || 12, n);
      case "m": return pad(at.getMinutes(), n);
      case "s": return pad(at.getSeconds(), n);
      case "S": return pad(at.getMilliseconds(), 3).slice(0, n);
      case "a": return chinese ? (hour < 12 ? "上午" : "下午") : hour < 12 ? "AM" : "PM";
      case "Z": case "x": return `${zone < 0 ? "-" : "+"}${pad(Math.floor(Math.abs(zone) / 60), 2)}${pad(Math.abs(zone) % 60, 2)}`;
      default: return all;
    }
  });
}

const PATTERNS: Record<string, [zh: string, en: string]> = {
  date: ["yyyy年M月d日", "MMM d, yyyy"], time: ["HH:mm", "h:mm a"], datetime: ["yyyy年M月d日 HH:mm", "MMM d, yyyy 'at' h:mm a"], day: ["EEEE", "EEEE"],
};

/** 填好变量，得到要插入的文字，光标处留着占位符。`nest` 要先做过。 */
export function fill(text: string, around: Around): string {
  const odd = new Set(strangers(text));
  let n = 0;
  let placed = false;
  return text.replace(HOLDER, (all, name: string, args: string, changes: string) => {
    const holder = read(all, name, args, changes);
    if (odd.has(all)) return all;
    let value: string;
    if (name === "cursor") {
      const first = !placed;
      placed = true;
      return first ? CURSOR : "";
    } else if (name === "clipboard") value = around.clipboard;
    else if (name === "uuid") value = around.uuid();
    else if (name === "argument") value = around.values[holder.args.name || `#${++n}`] ?? holder.args.default ?? "";
    else if (DATES.includes(name)) {
      const at = shift(around.now, holder.args.offset ?? "")!;
      value = format(at, holder.args.format ?? PATTERNS[name]![around.chinese ? 0 : 1], around.chinese);
    } else return all;
    for (const change of holder.changes) value = CHANGES[change]!(value);
    return around.protect?.(value) ?? value;
  });
}

/** 去掉占位符，告诉光标在第几个字符。 */
export function placeCursor(text: string): { text: string; cursor?: number } {
  const at = text.indexOf(CURSOR);
  return at < 0 ? { text } : { text: text.replaceAll(CURSOR, ""), cursor: at };
}

/** 用户打缩写时的大小写：和登记的一样、第一个字母大写、全部大写。 */
export type Manner = "as" | "title" | "upper";
/** 不动的部分：没认出来的变量；`html` 里还有标记和转义。 */
const FIXED = /(\{[a-z-]+(?:\s[^{}]*)?\})/;
const FIXED_HTML = /(<[^>]*>|&#?\w+;|\{[a-z-]+(?:\s[^{}]*)?\})/;
/** 把结果改成打的那种大小写。要在 `placeCursor` 以前做，大写后字数可能会变。 */
export function recase(text: string, manner: Manner, html = false): string {
  if (manner === "as") return text;
  let first = true;
  const lift = (part: string) => manner === "upper" ? part.toUpperCase() : !first ? part : part.replace(/\p{L}/u, (letter) => {
    first = false;
    return letter.toUpperCase();
  });
  return text.split(html ? FIXED_HTML : FIXED).map((part, i) => (i % 2 ? part : lift(part))).join("");
}
