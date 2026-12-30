// 把笔记变成带排版的 HTML，复制时和原文一起放进剪贴板。
import { TextView, type TextViewBlock, type TextViewInline } from "nsh/base";

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const TAGS: Record<string, string> = { strong: "strong", emphasis: "em", strikethrough: "s", underline: "u", superscript: "sup", subscript: "sub", small: "small", highlight: "mark", textStyle: "span" };
/** 邮件只认写在标签上的样式。 */
const CODE = `style="font-family:Menlo,Consolas,monospace;font-size:0.92em;background:#f2f2f4;padding:1px 4px;border-radius:4px"`;
const PRE = `style="font-family:Menlo,Consolas,monospace;font-size:0.92em;background:#f2f2f4;padding:10px 12px;border-radius:6px;white-space:pre-wrap"`;
const QUOTE = `style="margin:0 0 1em;padding-left:12px;border-left:3px solid #d0d0d5;color:#55555b"`;
const CELL = `style="border:1px solid #d0d0d5;padding:4px 10px;text-align:left"`;

const inline = (all: TextViewInline[]): string => all.map((one): string => {
  switch (one.type) {
    case "text": return escape(one.text).replace(/\n/g, "<br>");
    case "code": return `<code ${CODE}>${escape(one.code)}</code>`;
    case "keyboard": return escape(one.text);
    case "break": return "<br>";
    // 只认网址和邮件，别的当普通文字
    case "link": return /^(https?|mailto):/i.test(one.url) ? `<a href="${escape(one.url)}">${inline(one.content)}</a>` : inline(one.content);
    // 图片在别处多半打不开，留下说明和网址
    case "image": return /^https?:/i.test(one.src) ? `<a href="${escape(one.src)}">${escape(one.alt || one.src)}</a>` : escape(one.alt ?? "");
    case "math": return escape(one.tex);
    case "footnoteReference": return `<sup>${one.index}</sup>`;
    case "custom": return "";
    default: return `<${TAGS[one.type]}>${inline(one.content)}</${TAGS[one.type]}>`;
  }
}).join("");
/** 一项里只有一段的不套 `<p>`，不然贴过去行距很大。 */
const item = (children: TextViewBlock[], loose?: boolean) => children.map((one) => (one.type === "paragraph" && !loose ? inline(one.content) : block(one))).join("");
function block(one: TextViewBlock): string {
  switch (one.type) {
    case "paragraph": return `<p>${inline(one.content)}</p>`;
    case "heading": return `<h${one.level}>${inline(one.content)}</h${one.level}>`;
    case "blockquote": return `<blockquote ${QUOTE}>${one.children.map(block).join("")}</blockquote>`;
    case "list": {
      const tag = one.ordered ? "ol" : "ul";
      const start = one.ordered && one.start !== undefined && one.start !== 1 ? ` start="${one.start}"` : "";
      // 邮件里不能有能点的方框，用字代替
      return `<${tag}${start}>${one.items.map((each) => (each.checked === undefined ? `<li>${item(each.children, one.loose)}</li>` : `<li style="list-style:none">${each.checked ? "☑" : "☐"} ${item(each.children, one.loose)}</li>`)).join("")}</${tag}>`;
    }
    case "codeBlock": return `<pre ${PRE}><code>${escape(one.code)}</code></pre>`;
    case "math": return `<p>${escape(one.tex)}</p>`;
    case "rule": return "<hr>";
    case "details": return `<p><strong>${inline(one.summary)}</strong></p>${one.children.map(block).join("")}`;
    case "table": return table(one);
    case "custom": return "";
  }
}
function table(one: Extract<TextViewBlock, { type: "table" }>): string {
  const line = (cells: { content: TextViewInline[] }[], tag: string) => `<tr>${cells.map((cell) => `<${tag} ${CELL}>${inline(cell.content)}</${tag}>`).join("")}</tr>`;
  return `<table style="border-collapse:collapse">${one.head.length ? line(one.head, "th") : ""}${(one.rows ?? []).map((row) => line(row, "td")).join("")}</table>`;
}
export function toHtml(markdown: string): string {
  // 笔记里敲的回车就是换行，和看排好的样子时一致
  const { blocks, footnotes = [] } = TextView.parse(markdown, READ);
  const notes = footnotes.map((note) => `<p><sup>${note.index}</sup> ${item(note.children)}</p>`).join("");
  return `<meta charset="utf-8">${blocks.map(block).join("")}${notes && `<hr>${notes}`}`;
}
/** 排好的样子里每个方框勾没勾，从上到下。 */
export function tasks(markdown: string): boolean[] {
  const inside = (all: TextViewBlock[]): boolean[] => all.flatMap((one) => (one.type === "list" ? one.items.flatMap((each) => [...(each.checked === undefined ? [] : [each.checked]), ...inside(each.children)]) : one.type === "blockquote" || one.type === "details" ? inside(one.children) : []));
  const { blocks, footnotes = [] } = TextView.parse(markdown, READ);
  return [...inside(blocks), ...footnotes.flatMap((note) => inside(note.children))];
}
/** 看排好的样子和复制用同一种读法。 */
export const READ = { html: false, math: false, preserveLineBreaks: true };
