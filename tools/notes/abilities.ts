// 给 AI 和“连着做”用的。只看和新写，不改用户写好的；删掉的不给。
import { abilities } from "atlas-sdk";
import { ask, change, titleOf } from "./store";

const HEAD = 300;
/** 返回的不能超过 256 KB，中文一个字三个字节。 */
const MOST = 60_000;
abilities({
  async search({ text, limit }) {
    const words = String(text).split(/\s+/).filter(Boolean).slice(0, 10);
    const found = await ask(["gone IS NULL", ...words.map(() => "text LIKE ? ESCAPE '\\'")].join(" AND "), words.map((word) => `%${word.replace(/[\\%_]/g, "\\$&")}%`), limit);
    return { items: found.map((n) => ({ id: n.id, title: titleOf(n.text), text: n.text.slice(0, HEAD), ...(n.text.length > HEAD && { cut: true }), changed: new Date(Number(n.at)).toISOString() })) };
  },
  async read({ id }) {
    const [one] = await ask("gone IS NULL AND id = ?", [id]);
    if (!one) throw new Error("There is no such note. Search again.");
    return { id: one.id, text: one.text.slice(0, MOST), ...(one.text.length > MOST && { cut: true }) };
  },
  async add({ text }) {
    if (!String(text).trim()) throw new Error("text is empty");
    const id = crypto.randomUUID();
    await change("INSERT INTO notes (id, text, at) VALUES (?, ?, ?)", [id, text, Date.now()]);
    return { id, title: titleOf(text) };
  },
});
