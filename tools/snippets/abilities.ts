// 给 AI 和“连着做”用的。
import { abilities } from "atlas-sdk";
import { alive, EMPTY, LONGEST, matching, prepare, save, tagsOf } from "./store";
import { refusal } from "./words";

/** 后台开始时也会读一遍，这里只补还没读好的那一下。 */
let read: Promise<void> | undefined;
const ready = () => (read ??= prepare().catch((error: unknown) => { read = undefined; throw error; }));
const MOST = 2000;

abilities({
  async search({ text, limit }) {
    await ready();
    const ids = await matching(text);
    const found = alive().filter((one) => !ids || ids.has(one.id));
    return { total: found.length, items: found.slice(0, limit).map((one) => ({ id: one.id, name: one.name, keyword: one.keyword, tags: tagsOf(one), text: one.body.slice(0, MOST), ...(one.body.length > MOST && { cut: true }) })) };
  },
  async save({ text, name, keyword, tags }) {
    await ready();
    if (!String(text).trim()) throw new Error("text is empty");
    if (text.length > LONGEST) throw new Error(`text can have up to ${LONGEST} characters`);
    const refused = refusal(keyword ?? "");
    if (refused) throw new Error(refused);
    await save({ ...EMPTY, body: text, name: name ?? "", keyword: keyword ?? "", tags: (tags ?? []).join(", ") });
    return { saved: true };
  },
});
