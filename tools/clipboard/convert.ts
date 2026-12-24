// 粘贴前转换文字。只算，不碰剪贴板。
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = (text: string) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] !== "#") return ENTITIES[name.toLowerCase()] ?? whole;
    const code = name[1]!.toLowerCase() === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });

const BLOCKS = new Set(["p", "div", "section", "article", "ul", "ol", "table", "blockquote", "header", "footer", "figure"]);
const HIDDEN = new Set(["style", "script", "head", "title"]);
const MARKS: Record<string, string> = { b: "**", strong: "**", i: "*", em: "*", s: "~~", del: "~~", strike: "~~" };

/** 网页里的富文本变成 Markdown。认不出的标签只留里面的字。 */
export function toMarkdown(html: string): string {
  let out = "";
  const lists: { ordered: boolean; n: number }[] = [];
  let hidden = 0;
  let pre = 0;
  let quote = 0;
  let cells = 0;
  let firstRow = false;
  const links: string[] = [];
  const line = (lines = 1) => {
    out = out.replace(/[ \t]+$/, "");
    const have = /\n*$/.exec(out)![0].length;
    if (out) out += "\n".repeat(Math.max(0, lines - have));
  };
  const body = html.replace(/<!--[\s\S]*?-->/g, "");
  for (const [, close, rawName, attributes, text] of body.matchAll(/<(\/?)([a-z][a-z0-9]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|([^<]+|<)/gi)) {
    if (rawName === undefined) {
      if (hidden) continue;
      if (pre) {
        out += decode(text!);
        continue;
      }
      const plain = decode(text!.replace(/[\s]+/g, " "));
      if (/(^|\n)$/.test(out) && !plain.trim()) continue;
      const start = /(^|\n|\s)$/.test(out) ? plain.trimStart() : plain;
      out += quote && /(^|\n)$/.test(out) ? `${"> ".repeat(quote)}${start}` : start;
      continue;
    }
    const name = rawName.toLowerCase();
    const end = close === "/";
    if (HIDDEN.has(name)) hidden = Math.max(0, hidden + (end ? -1 : 1));
    else if (hidden) continue;
    else if (name === "br") line();
    else if (name === "hr") {
      line(2);
      out += "---";
      line(2);
    } else if (/^h[1-6]$/.test(name)) {
      line(2);
      if (!end) out += `${"#".repeat(Number(name[1]))} `;
    } else if (name === "pre") {
      line(end ? 1 : 2);
      out += end ? "```" : "```\n";
      if (end) line(2);
      pre = Math.max(0, pre + (end ? -1 : 1));
    } else if (name === "code") out += pre ? "" : "`";
    else if (MARKS[name]) {
      // 加粗两头的空格要留在外面，不然不是合法的写法
      const mark = MARKS[name];
      const trailing = end ? /\s*$/.exec(out)![0] : "";
      if (end && out.slice(0, out.length - trailing.length).endsWith(mark)) out = out.slice(0, -trailing.length - mark.length || undefined) + trailing;
      else out = out.slice(0, out.length - trailing.length) + mark + trailing;
    } else if (name === "a") {
      if (!end) {
        links.push(decode(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attributes ?? "")?.slice(1).find((x) => x !== undefined) ?? ""));
        if (links.at(-1)) out += "[";
      } else {
        const to = links.pop();
        if (to) out += `](${to.replace(/[()\s]/g, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, "0")}`)})`;
      }
    } else if (name === "img") {
      const get = (key: string) => decode(new RegExp(`\\b${key}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(attributes ?? "")?.slice(1).find((x) => x !== undefined) ?? "");
      if (/^https?:/.test(get("src"))) out += `![${get("alt")}](${get("src")})`;
    } else if (name === "li") {
      line();
      const list = lists.at(-1);
      if (!end) out += `${"  ".repeat(Math.max(0, lists.length - 1))}${list?.ordered ? `${++list.n}.` : "-"} `;
    } else if (name === "tr") {
      line();
      if (!end) {
        cells = 0;
        out += "|";
      } else if (firstRow) {
        out += `|${" --- |".repeat(cells)}`;
        firstRow = false;
        line();
      }
    } else if (name === "td" || name === "th") {
      out += end ? " |" : " ";
      cells += end ? 0 : 1;
    } else if (BLOCKS.has(name)) {
      if (name === "ul" || name === "ol") {
        if (end) lists.pop();
        else lists.push({ ordered: name === "ol", n: 0 });
      }
      if (name === "table") firstRow = !end;
      line(lists.length && (name === "p" || name === "div" || ((name === "ul" || name === "ol") && lists.length > (end ? 0 : 1))) ? 1 : 2);
      if (name === "blockquote") quote = Math.max(0, quote + (end ? -1 : 1));
    }
  }
  return out.replace(/\n{3,}/g, "\n\n").trim();
}

/** 整理好的 JSON；不是 JSON 就是 `null`。 */
export function tidyJson(text: string): string | null {
  if (!/^\s*[[{]/.test(text)) return null;
  try {
    JSON.parse(text);
  } catch {
    return null;
  }
  // 自己缩进，不用 `JSON.stringify`，那样长数字会变样
  let out = "";
  let depth = 0;
  for (const [token] of text.matchAll(/"(?:[^"\\]|\\.)*"|[[\]{}:,]|[^\s[\]{}:,"]+/g)) {
    const newline = () => (out += `\n${"  ".repeat(depth)}`);
    if (token === "}" || token === "]") {
      depth--;
      if (/[[{]$/.test(out)) out += token;
      else {
        newline();
        out += token;
      }
      continue;
    }
    if (/[[{,]$/.test(out) && depth) newline();
    out += token === ":" ? ": " : token;
    if (token === "{" || token === "[") depth++;
  }
  return out;
}

export const joinLines = (text: string) =>
  text.split(/\r?\n/).map((x) => x.trim()).filter(Boolean).reduce((all, next) => {
    // 中文之间不加空格
    const glue = !all || (/[\u3000-\u9fff\uff00-\uffef]$/.test(all) && /^[\u3000-\u9fff\uff00-\uffef]/.test(next)) ? "" : " ";
    return all + glue + next;
  }, "");

export const dropEmptyLines = (text: string) => text.split(/\r?\n/).filter((x) => x.trim()).join("\n");
export const linesOf = (text: string) => text.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
