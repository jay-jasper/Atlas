// 正则：找出全部匹配。写得不好的正则会卡死，所以数着时间，到点就停。
export interface Match {
  from: number;
  to: number;
  text: string;
  /** 编号或名字，和匹配到的内容；没参与匹配的是 `null`。 */
  groups: { name: string; text: string | null }[];
}
export interface Outcome {
  matches: Match[];
  error?: string;
  /** 太慢，没找完。 */
  slow?: boolean;
  /** 太多，没列完。 */
  more?: boolean;
}
const MOST = 2000;
const TIME = 250;

/** 认得 `/…/gi` 的写法。 */
export function parse(source: string, flags: string): { source: string; flags: string } {
  const m = /^\/(.+)\/([a-z]*)$/s.exec(source.trim());
  return m ? { source: m[1]!, flags: m[2]! } : { source, flags };
}

/**
 * 有没有"重复里面又重复"这类会越来越慢的写法。
 * shortcut: 引擎不能中途打断一次匹配，只能事先认出来；漏掉的由 Atlas 发现没回应再重启工具。
 */
export function risky(source: string): boolean {
  const plain = source.replace(/\\./g, "x").replace(/\[(?:\\.|[^\]])*\]/g, "x");
  const again = /[+*]|\{\d+,\d*\}/;
  const stack: { inner: boolean; either: boolean }[] = [];
  for (let i = 0; i < plain.length; i++) {
    const c = plain[i]!;
    const top = stack.at(-1);
    if (c === "(") stack.push({ inner: false, either: false });
    else if (c === "|" && top) top.either = true;
    else if (c === ")") {
      const group = stack.pop();
      const next = plain.slice(i + 1, i + 8);
      const repeats = /^(?:[+*]|\{\d+,\d*\})/.test(next);
      if (group && repeats && (group.inner || group.either)) return true;
      if (stack.length && (repeats || group?.inner)) stack.at(-1)!.inner = true;
    } else if (top && again.test(c)) top.inner = true;
  }
  return false;
}

export function find(source: string, flags: string, text: string, now: () => number = Date.now): Outcome {
  if (!source) return { matches: [] };
  let pattern: RegExp;
  try {
    pattern = new RegExp(source, [...new Set(`${flags}g`)].join(""));
  } catch (error) {
    return { matches: [], error: (error as Error).message };
  }
  const only = !flags.includes("g");
  // 有风险的只在短的文字上试
  if (risky(source) && text.length > 28) return { matches: [], slow: true };
  const matches: Match[] = [];
  const start = now();
  for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
    const names = new Map(Object.keys(m.groups ?? {}).map((name) => [m.groups![name], name]));
    matches.push({
      from: m.index, to: m.index + m[0].length, text: m[0],
      groups: m.slice(1).map((value, i) => ({ name: names.get(value) !== undefined && value !== undefined ? `${i + 1} ${names.get(value)}` : String(i + 1), text: value ?? null })),
    });
    if (only) break;
    if (m[0] === "") pattern.lastIndex += text.codePointAt(m.index)! > 0xffff ? 2 : 1; // 空的匹配不往前走就停不下来
    if (matches.length >= MOST) return { matches, more: true };
    if (now() - start > TIME) return { matches, slow: true };
  }
  return { matches };
}
export function replace(source: string, flags: string, text: string, by: string): string {
  return text.replace(new RegExp(source, flags), by.replace(/\\n/g, "\n").replace(/\\t/g, "\t"));
}
/** 切成一段段，画高亮用。 */
export function pieces(text: string, matches: Match[]): { text: string; match: number | null }[] {
  const out: { text: string; match: number | null }[] = [];
  let at = 0;
  matches.forEach((m, i) => {
    if (m.from > at) out.push({ text: text.slice(at, m.from), match: null });
    if (m.to > m.from) out.push({ text: m.text, match: i });
    at = m.to;
  });
  if (at < text.length) out.push({ text: text.slice(at), match: null });
  return out;
}
