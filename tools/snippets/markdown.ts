// 带格式的片段用 Markdown 写。插入时变成 HTML，只收纯文本的应用拿到去掉记号的文字。

const SPECIAL = /[\\*_~`[\]#>+.!()-]/g;
/** 变量的值里有星号这些，不当记号。 */
export const protect = (value: string) => value.replace(SPECIAL, "\\$&");

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const INLINE = /\\([\\*_~`[\]#>+.!()-])|`([^`]+)`|\[((?:\\.|[^\]\\])*)\]\(([^)\s]+)\)|\*\*((?:\\.|[^\\])+?)\*\*|~~((?:\\.|[^\\])+?)~~|\*((?:\\.|[^*\\])+?)\*|_((?:\\.|[^_\\])+?)_/g;

type Both = { html: string; plain: string };
const both = (tag: string, inner: Both): Both => ({ html: `<${tag}>${inner.html}</${tag}>`, plain: inner.plain });

function inline(text: string): Both {
  let [html, plain, last] = ["", "", 0];
  const add = (more: Both) => {
    html += more.html;
    plain += more.plain;
  };
  for (const m of text.matchAll(INLINE)) {
    const before = text.slice(last, m.index);
    add({ html: escape(before), plain: before });
    last = m.index + m[0].length;
    const [, literal, code, label, link, bold, strike, star, under] = m;
    if (literal !== undefined) add({ html: escape(literal), plain: literal });
    else if (code !== undefined) add({ html: `<code>${escape(code)}</code>`, plain: code });
    else if (label !== undefined) {
      const inner = inline(label);
      const to = link!.replace(/\\(.)/g, "$1");
      // 只认网址和邮件，别的当普通文字
      add(/^(https?|mailto):/i.test(to) ? { html: `<a href="${escape(to)}">${inner.html}</a>`, plain: inner.plain } : { html: escape(m[0]), plain: m[0] });
    } else if (bold !== undefined) add(both("b", inline(bold)));
    else if (strike !== undefined) add(both("s", inline(strike)));
    else add(both("i", inline(star ?? under!)));
  }
  const rest = text.slice(last);
  add({ html: escape(rest), plain: rest });
  return { html, plain };
}

export function render(markdown: string): Both {
  const html: string[] = [];
  const plain: string[] = [];
  let list = "";
  const setList = (next: string) => {
    if (list !== next) html.push(...[list && `</${list}>`, next && `<${next}>`].filter(Boolean));
    list = next;
  };
  for (const line of markdown.split("\n")) {
    const [, marks, heading] = /^(#{1,3}) (.*)$/.exec(line) ?? [];
    const [, bullet] = /^[-*+] (.*)$/.exec(line) ?? [];
    const [, number, numbered] = /^(\d+)\. (.*)$/.exec(line) ?? [];
    setList(bullet !== undefined ? "ul" : numbered !== undefined ? "ol" : "");
    const inner = inline(heading ?? bullet ?? numbered ?? line);
    if (marks) html.push(both(`h${marks.length}`, inner).html);
    else if (list) html.push(both("li", inner).html);
    else html.push(`<div>${inner.html || "<br>"}</div>`);
    plain.push(bullet !== undefined ? `• ${inner.plain}` : numbered !== undefined ? `${number}. ${inner.plain}` : inner.plain);
  }
  setList("");
  return { html: `<meta charset="utf-8">${html.join("")}`, plain: plain.join("\n") };
}
