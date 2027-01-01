// 给 AI 和“连着做”用的。像密钥的一律打码：给出去就收不回来了。
import { abilities, clipboard } from "atlas-sdk";
import { byId, find, fullText, type Item, KINDS, type Kind } from "./history";
import { mask } from "./secret";

const HEAD = 300;
/** 一次给多少字，中文也放得进 256 KB。 */
const PART = 50_000;
/** 列表里只有开头一段，密钥可能正好被切断，认不出来，所以长的先读全再打码。 */
const headOf = async (one: Item) => mask(one.kind === "image" ? (one.ocr ?? "") : one.text.length < HEAD ? one.text : await fullText(one.id)).slice(0, HEAD);

abilities({
  async search({ text, kind, limit }) {
    const { items, total } = await find(text, { kind: KINDS.includes(kind) ? (kind as Kind) : "all" }, true, limit);
    return {
      total,
      items: await Promise.all(items.map(async (one) => ({
        id: one.id, kind: one.kind, text: await headOf(one), ...(one.name && { name: mask(one.name) }), app: one.sourceName, copied: new Date(one.at).toISOString(), pinned: one.pinned === 1,
      }))),
    };
  },
  async read({ id, from }) {
    if (!(await byId(id))) throw new Error("There is no such item. It may have been deleted.");
    const text = mask(await fullText(id));
    return { text: text.slice(from, from + PART), length: text.length, ...(text.length > from + PART && { next: from + PART }) };
  },
  async put({ text }) {
    await clipboard.write({ text });
    return { copied: true };
  },
});
