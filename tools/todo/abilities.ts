// 给 AI 和“连着做”用的。只管自己的待办，系统的提醒事项不给。
import { abilities } from "atlas-sdk";
import { dateOf, keyOf } from "../shared/when";
import type { Todo } from "./plan";
import { add, addList, byId, load, loaded, today, todos, toggle } from "./store";
import { whenText } from "./words";

const ready = async () => void (loaded() || (await load()));
const two = (n: number) => String(n).padStart(2, "0");
const shown = (t: Todo) => ({
  id: t.id, title: t.title, day: t.day, time: t.time === null ? null : `${two(Math.floor(t.time / 60))}:${two(t.time % 60)}`,
  ...(t.repeat && { repeat: t.repeat }), ...(t.list && { list: t.list }), ...(t.memo && { memo: t.memo.slice(0, 1000) }), ...(t.done !== null && { done: new Date(t.done).toISOString() }),
});
const open = (id: string) => {
  const one = byId(id);
  if (!one) throw new Error("There is no such to-do. List them again.");
  if (one.done !== null) throw new Error("It's already done.");
  return one;
};
abilities({
  async list({ which, text, limit }) {
    await ready();
    const words = String(text).toLowerCase().split(/\s+/).filter(Boolean);
    const found = todos()
      .filter((t) => (which === "done" ? t.done !== null : t.done === null && (which === "open" || (t.day !== null && t.day <= today()))))
      .filter((t) => words.every((word) => `${t.title} ${t.memo} ${t.list}`.toLowerCase().includes(word)))
      .sort((a, b) => (which === "done" ? b.done! - a.done! : (a.day ?? "9").localeCompare(b.day ?? "9") || (a.time ?? -1) - (b.time ?? -1) || a.made - b.made));
    return { today: today(), total: found.length, items: found.slice(0, limit).map(shown) };
  },
  async add({ title, day, time, list, memo }) {
    await ready();
    const name = String(title).trim();
    if (!name) throw new Error("title is empty");
    // 2 月 30 日这样的，写出来不是原来那天
    if (day && (!/^\d{4}-\d\d-\d\d$/.test(day) || keyOf(dateOf(day)) !== day)) throw new Error("day must be a real date like 2026-01-31");
    const clock = time ? /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(time) : null;
    if (time && !clock) throw new Error("time must look like 15:00");
    if (list) await addList(list);
    return shown(await add({ title: name, day: day ?? (clock ? today() : null), time: clock ? Number(clock[1]) * 60 + Number(clock[2]) : null, repeat: "" }, { list: list ?? "", memo: memo ?? "" }));
  },
  finish: {
    async run({ id }) {
      await ready();
      const one = open(id);
      await toggle(id);
      return { finished: one.title };
    },
    async label({ id }) {
      await ready();
      const one = open(id);
      return [one.title, whenText(one)].filter(Boolean).join("  ");
    },
  },
});
