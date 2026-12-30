// 片段展开以后的样子。和真的展开走同一条路，只是不读剪贴板、也不问人，那两处写上说明。
import { argumentsOf, type Around, fill, nest } from "./fill";
import { protect, render } from "./markdown";

export interface Piece {
  text: string;
  /** `value` 是变量填进去的，`cursor` 是光标停的地方。 */
  kind: "plain" | "value" | "cursor";
}
const [CURSOR, OPEN, SHUT] = ["\ue000", "\ue001", "\ue002"];

export function preview(draft: { body: string; rich: boolean }, around: Omit<Around, "values" | "protect">, ask: string): { pieces: Piece[]; html?: string; /** 去掉格式的字，试打框里用。 */ plain: string } {
  const body = nest(draft.body, around.snippet);
  const values = Object.fromEntries(argumentsOf(body).map((a) => [a.name, a.default || a.options[0] || (a.name.startsWith("#") ? ask : a.name)]));
  const filled = fill(body, { ...around, values, protect: (value) => OPEN + (draft.rich ? protect(value) : value) + SHUT });
  const rich = draft.rich ? render(filled) : undefined;
  const pieces: Piece[] = [];
  let kind: Piece["kind"] = "plain";
  for (const text of (rich?.plain ?? filled).split(/([\ue000-\ue002])/)) {
    if (text === CURSOR) pieces.push({ text: "", kind: "cursor" });
    else if (text === OPEN) kind = "value";
    else if (text === SHUT) kind = "plain";
    else if (text) pieces.push({ text, kind });
  }
  return { pieces, plain: pieces.map((piece) => piece.text).join(""), ...(rich && { html: rich.html.replace(/[\ue000-\ue002]/g, "") }) };
}

const FEW = 600;
/** 列表里的一行：换行变成空格，光标不画。只看开头一截，几百条也快。 */
export function glance(body: string, show: (body: string) => Piece[]): Piece[] {
  const start = body.length > FEW ? body.slice(0, FEW).replace(/\{[^{}]*$/, "") : body;
  let first = true;
  return show(start).flatMap((piece) => {
    const text = piece.text.replace(/\s+/g, " ");
    const kept = first ? text.trimStart() : text;
    if (!kept) return [];
    first = false;
    return [{ ...piece, text: kept }];
  });
}
