// 原文怎么分、译文怎么拼：接上断开的行，按段落分批，滤掉 AI 的思考，左右两页按段对上。都是纯函数。

/** 原文的一段。`raw` 是原来的几行，`text` 是接好以后的，`gap` 是后面空了几行。 */
export interface Block {
  raw: string;
  text: string;
  gap: number;
}
/** 一次送去翻的。从第 `first` 段到第 `last` 段；一段太长分成几批时，几批的段是同一段。 */
export interface Batch {
  text: string;
  first: number;
  last: number;
}
/** 译文的一段，对着原文的哪几段。 */
export interface Row {
  first: number;
  last: number;
  text: string;
  gap: number;
}

/** 一个中文字算两格宽。 */
const wide = (text: string) => [...text].reduce((sum, c) => sum + (c.codePointAt(0)! >= 0x1100 ? 2 : 1), 0);
/** 中文、日文字之间不加空格；韩文要。 */
const TIGHT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303f\uff00-\uffef“”‘’…—]/u;
const ENDS = /[.。!！?？;；:：…]["”’'」』)）\]]*$/;
const LIST = /^\s*(?:[-*+•‣▪◦·–—]\s+|(?:\d{1,3}|[a-zA-Z]|[ivx]{2,4})[.)]\s+|\d{1,3}[.、）)](?=\p{Script=Han})|[（(](?:\d{1,3}|[a-z]|[一二三四五六七八九十]+)[)）]|[①-⑳]|[一二三四五六七八九十]{1,3}、|第[\d一二三四五六七八九十百]+[章节条])/u;
const MARKED = /^\s*(?:#{1,6}\s|>|\||```|~~~|={3,}|-{3,})|\|\s*$/;
const LABEL = /^\s*[\p{L}\p{N} ]{1,14}[:：]\s*\S/u;
const CODE = /^(?: {4,}|\t)|[{}]\s*$|^\s*(?:[}\])]|\/\/|\/\*|#include|<\/?[a-z][^>]*>)|[=(){}[\]].*;\s*$|^\s*(?:const|let|var|import|export|def|class|func|function|fn|return|if|for|while|public|private|static)\b.*[=({:;]/;
/** 短于这么多格的行不会是排版断开的，例如歌词、清单。 */
const NARROW = 36;
/** 宽过这么多的不会是一行排版，是没断过的整段。 */
const BROAD = 130;

const special = (line: string) => MARKED.test(line) || CODE.test(line);
const indent = (line: string) => wide(/^\s*/.exec(line)![0]);
const lower = (line: string) => /^\p{Ll}/u.test(line);

/** 这一行是不是被排版断开的，下一行接着它。`page` 是这一页一行有多宽，`many` 是这么宽的不止一行，这一段也不止两行。 */
function broken(line: string, next: string, page: number, many: boolean): boolean {
  if (special(line) || special(next) || LIST.test(next)) return false;
  if (LABEL.test(next) && !lower(next)) return false;
  // 往里缩的是新的一段；列表的第二行本来就缩着
  if (indent(next) > indent(line) && !LIST.test(line)) return false;
  const width = wide(line.trimEnd());
  if (/\p{L}[-\u00ad]$/u.test(line.trimEnd()) && /^\s*[\p{L}\p{N}]/u.test(next)) return width >= NARROW / 2;
  if (width < NARROW || width > BROAD) return false;
  if (ENDS.test(line.trimEnd())) return many && width >= page * 0.93;
  return lower(next.trimStart()) ? width >= page * 0.6 : width >= page * 0.8;
}
function joined(line: string, next: string): string {
  const [head, tail] = [line.trimEnd(), next.trim()];
  if (head.endsWith("\u00ad")) return head.slice(0, -1) + tail;
  if (/\p{L}-$/u.test(head)) {
    // “state-of-the-” 这种本来就有横线的，和后面是大写、数字的，横线留着
    const word = /[^\s]*$/.exec(head)![0].slice(0, -1);
    return (word.includes("-") || !lower(tail) || /^(?:well|self|half|non)$/i.test(word) ? head : head.slice(0, -1)) + tail;
  }
  return head + (TIGHT.test(head.at(-1)!) || TIGHT.test(tail[0]!) ? "" : " ") + tail;
}

/** 分成段。`join` 是接上 PDF 里断开的行；段落之间的空行、列表、代码不动。 */
export function blocksOf(text: string, join = true): Block[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const widths = lines.filter((line) => !special(line)).map((line) => wide(line.trimEnd())).filter((width) => width <= BROAD);
  const page = Math.max(0, ...widths);
  const full = widths.filter((width) => width >= page * 0.93).length > 1;
  const blocks: Block[] = [];
  let fenced = false;
  /** 上一行没断完，这一行接上去。 */
  let going = false;
  lines.forEach((line, at) => {
    if (!line.trim()) {
      if (blocks.length) blocks.at(-1)!.gap++;
      going = false;
      return;
    }
    const last = blocks.at(-1);
    if (going && last) {
      last.raw += `\n${line}`;
      last.text = joined(last.text, line);
    } else blocks.push({ raw: line, text: line.trimEnd(), gap: 0 });
    const fence = /^\s*(?:```|~~~)/.test(line);
    if (fence) fenced = !fenced;
    const next = lines[at + 1];
    const many = full && Boolean(next?.trim() && (lines[at - 1]?.trim() || lines[at + 2]?.trim()));
    going = join && !fenced && !fence && Boolean(next?.trim()) && broken(line, next!, page, many);
  });
  return blocks;
}
/** 接上了几处。 */
export const joins = (blocks: Block[]) => blocks.reduce((sum, block) => sum + block.raw.split("\n").length - 1, 0);

/** 一段太长时在句子后面断开；一句就太长的只好硬断。 */
function sentences(text: string, size: number): string[] {
  const out: string[] = [];
  for (const one of text.match(/[^.。!！?？]+(?:[.。!！?？]+["”’」』)）]*\s*|$)|[.。!！?？]+\s*/g) ?? [text]) {
    if (out.length && out.at(-1)!.length + one.length <= size) out[out.length - 1] += one;
    else out.push(one);
  }
  return out.flatMap((one) => (one.length <= size ? [one] : Array.from({ length: Math.ceil(one.length / size) }, (_, n) => one.slice(n * size, (n + 1) * size)))).map((one) => one.trim()).filter(Boolean);
}
/** 按段落分批，每批不超过 `size` 个字。`size` 是 0 就一段一批。 */
export function batchesOf(blocks: Block[], size: number): Batch[] {
  const batches: Batch[] = [];
  blocks.forEach((block, n) => {
    const last = batches.at(-1);
    if (size && block.text.length > size) return void batches.push(...sentences(block.text, size).map((text) => ({ text, first: n, last: n })));
    const between = "\n".repeat(1 + (blocks[n - 1]?.gap ?? 0));
    // 前一批是一段的后半截时不往上接，那样对不上是哪段
    if (last && size && last.last === n - 1 && blocks[last.first]!.text.length <= size && last.text.length + between.length + block.text.length <= size) {
      last.text += between + block.text;
      last.last = n;
    } else batches.push({ text: block.text, first: n, last: n });
  });
  return batches;
}

/** 还没翻好的几批，后面的先好了时，占着它的位置。 */
export const HOLE = "……";
/** 把各批的译文按原来的先后拼起来，一段对一段。`made` 里没有的是还没来；`to` 是翻成什么，几截拼一段时看要不要空格。 */
export function rowsOf(blocks: Block[], batches: Batch[], made: (string | undefined)[], to: string): Row[] {
  const rows: Row[] = [];
  const end = made.findLastIndex((one) => one);
  batches.slice(0, end + 1).forEach((batch, n) => {
    const text = made[n] || HOLE;
    const before = rows.at(-1);
    if (before && before.last === batch.first) {
      before.text += (/^(?:zh|ja|th)/.test(to) ? "" : " ") + text;
      return;
    }
    const lines = text.split("\n").filter((line) => line.trim());
    const count = batch.last - batch.first + 1;
    if (count > 1 && lines.length <= count && (lines.length === count || n === end)) {
      return void lines.forEach((line, at) => rows.push({ first: batch.first + at, last: batch.first + at, text: line, gap: blocks[batch.first + at]!.gap }));
    }
    rows.push({ first: batch.first, last: batch.last, text, gap: blocks[batch.last]!.gap });
  });
  return rows;
}
export const textOf = (rows: Row[]) => rows.map((row, n) => row.text + (n < rows.length - 1 ? "\n".repeat(row.gap + 1) : "")).join("");

/** 译文翻回来以后，和原文一段对一段。`back` 的段是译文的第几行；两边分得不一样的，凑到能对上为止算一段。还没翻回来的是空的。 */
export function pairsOf(blocks: Block[], rows: Row[], back: Row[]): { source: string; back: string }[] {
  const pairs: { source: string; back: string }[] = [];
  let line = 0;
  let next = 0;
  for (let n = 0; n < rows.length; n++) {
    const first = rows[n]!.first;
    const said: string[] = [];
    let end = line + linesOf(rows[n]!.text);
    while (next < back.length && back[next]!.first < end) {
      said.push(back[next]!.text);
      // 翻回来的这段跨到了后面几段
      while (back[next]!.last >= end && n < rows.length - 1) end += linesOf(rows[++n]!.text);
      next++;
    }
    line = end;
    pairs.push({ source: blocks.slice(first, rows[n]!.last + 1).map((block) => block.text).join("\n"), back: said.join("\n") });
  }
  return pairs;
}
const linesOf = (text: string) => text.split("\n").filter((one) => one.trim()).length;

const TAG = "think|thinking|thought|reasoning";
/** 滤掉 AI 的思考。话还没说完时，刚开了个头的标记也先不给看。原文里就有这种标记的不滤，那是要翻的。 */
export function spoken(said: string, source: string, done: boolean): string {
  if (new RegExp(`</?(?:${TAG})>`, "i").test(source)) return said;
  let text = said.replace(new RegExp(`<(${TAG})(?:\\s[^>]*)?>[^]*?</\\1>\\s*`, "gi"), "");
  // 有的只写了收尾的，前面全是思考
  text = text.replace(new RegExp(`^[^]*</(?:${TAG})>\\s*`, "i"), "");
  text = text.replace(new RegExp(`<(?:${TAG})(?:\\s[^>]*)?>[^]*$`, "i"), "");
  if (!done) {
    const half = /<\/?[a-z]*$/i.exec(text)?.[0];
    if (half && TAG.split("|").some((tag) => `<${tag}`.startsWith(half.toLowerCase()) || `</${tag}`.startsWith(half.toLowerCase()))) text = text.slice(0, -half.length);
  }
  return done ? text.trim() : text.trimStart();
}

/** 一页滚到 `y`，另一页该滚到哪：按段对，段里按比例。`from`、`to` 是同样几段在两页上的顶。 */
export function across(y: number, from: number[], to: number[]): number {
  const n = from.findLastIndex((top) => top <= y);
  if (n < 0 || from.length !== to.length) return y;
  if (n === from.length - 1) return to[n]! + y - from[n]!;
  const part = (y - from[n]!) / Math.max(1, from[n + 1]! - from[n]!);
  return to[n]! + part * (to[n + 1]! - to[n]!);
}
