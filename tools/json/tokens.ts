// 排版 JSON。只动空白，数字、转义和键的顺序都是原文。
export interface Token {
  kind: "{" | "}" | "[" | "]" | "," | ":" | "string" | "number" | "word";
  text: string;
  at: number;
}
export class Mistake extends Error {
  constructor(readonly what: "end" | "unexpected" | "string" | "key" | "comma" | "extra", readonly at: number, readonly line: number, readonly column: number, readonly near: string) {
    super(`${line}:${column} ${what}`);
  }
}

const PATTERN = /\s*(?:([{}[\],:])|("(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*")|(-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)(?![\w.])|(true|false|null)(?!\w))/y;

export function mistake(text: string, what: Mistake["what"], at: number): Mistake {
  const before = text.slice(0, at).split("\n");
  return new Mistake(what, at, before.length, before.at(-1)!.length + 1, text.slice(at, at + 12).split("\n")[0]!);
}

export function* read(text: string): Generator<Token> {
  let at = 0;
  const end = text.trimEnd().length;
  while (at < end) {
    PATTERN.lastIndex = at;
    const m = PATTERN.exec(text);
    if (!m) {
      const from = at + /^\s*/.exec(text.slice(at))![0].length;
      throw mistake(text, text[from] === '"' ? "string" : "unexpected", from);
    }
    const body = m[1] ?? m[2] ?? m[3] ?? m[4]!;
    yield { kind: (m[1] as Token["kind"]) ?? (m[2] !== undefined ? "string" : m[3] !== undefined ? "number" : "word"), text: body, at: PATTERN.lastIndex - body.length };
    at = PATTERN.lastIndex;
  }
}

/** `indent` 空的是压成一行。写得不对就抛 `Mistake`。 */
export function format(text: string, indent: string): string {
  const out: string[] = [];
  /** 每层是对象还是数组。 */
  const open: ("{" | "[")[] = [];
  /** 接下来能是什么。 */
  let want: "value" | "first" | "key" | "firstKey" | "colon" | "next" = "value";
  const line = () => (indent ? `\n${indent.repeat(open.length)}` : "");
  for (const token of read(text)) {
    const { kind, at } = token;
    const wrong = (what: Mistake["what"]) => mistake(text, what, at);
    if (want === "next") {
      const inside = open.at(-1);
      if (!inside) throw wrong("extra");
      if (kind === ",") {
        out.push(",", line());
        want = inside === "{" ? "key" : "value";
      } else if (kind === (inside === "{" ? "}" : "]")) {
        open.pop();
        out.push(line(), kind);
      } else throw wrong(kind === "string" || kind === "number" || kind === "word" || kind === "{" || kind === "[" ? "comma" : "unexpected");
    } else if (want === "colon") {
      if (kind !== ":") throw wrong("unexpected");
      out.push(indent ? ": " : ":");
      want = "value";
    } else if (want === "key" || want === "firstKey") {
      if (want === "firstKey" && kind === "}") {
        open.pop();
        out.push("}");
        want = "next";
      } else if (kind === "string") {
        if (want === "firstKey") out.push(line());
        out.push(token.text);
        want = "colon";
      } else throw wrong("key");
    } else if (want === "first" && kind === "]") {
      open.pop();
      out.push("]");
      want = "next";
    } else {
      if (kind === "}" || kind === "]" || kind === "," || kind === ":") throw wrong("unexpected");
      if (want === "first") out.push(line());
      out.push(token.text);
      if (kind === "{" || kind === "[") {
        open.push(kind);
        want = kind === "{" ? "firstKey" : "first";
      } else want = "next";
    }
  }
  if (want !== "next" || open.length) throw mistake(text, "end", text.length);
  return out.join("");
}

export interface Row {
  id: string;
  depth: number;
  /** 对象里的键，数组里的序号。 */
  key: string;
  /** 值的原文；对象和数组是空的。 */
  value: string;
  kind: "object" | "array" | "string" | "number" | "word";
  /** 里面有几个。 */
  count: number;
  /** 像 `a.b[0]` 的位置。 */
  path: string;
}

/** 摊平成一行行，画树用。已经确定写得对。 */
export function rowsOf(text: string): Row[] {
  const rows: Row[] = [];
  const parents: Row[] = [];
  let key: string | null = null;
  for (const { kind, text: body } of read(text)) {
    const parent = parents.at(-1);
    if (kind === "}" || kind === "]") {
      parents.pop();
      continue;
    }
    if (kind === "," || kind === ":") continue;
    if (parent?.kind === "object" && key === null) {
      key = JSON.parse(body) as string;
      continue;
    }
    const name = parent ? (key ?? String(parent.count)) : "";
    const path = !parent ? "" : parent.kind === "array" ? `${parent.path}[${name}]` : /^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(name) ? `${parent.path}${parent.path && "."}${name}` : `${parent.path}[${JSON.stringify(name)}]`;
    const row: Row = {
      id: String(rows.length), depth: parents.length, key: name, path, count: 0, value: kind === "{" || kind === "[" ? "" : body,
      kind: kind === "{" ? "object" : kind === "[" ? "array" : (kind as "string" | "number" | "word"),
    };
    if (parent) parent.count++;
    rows.push(row);
    key = null;
    if (kind === "{" || kind === "[") parents.push(row);
  }
  return rows;
}
