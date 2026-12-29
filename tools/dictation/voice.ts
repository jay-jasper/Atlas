// 语音输入的设置、说过的话，和听写程序之间的来往。
import { ask, db, look, say, toast } from "atlas-sdk";
import { signal } from "nsh";
import { helper } from "../shared/helper";
import { saved } from "../shared/saved";

export const FIRST = { key: "right-option", language: "", mic: "", hints: "", pill: true, place: undefined as number[] | undefined };
export const options = saved("options", FIRST);
const changed = signal(0);
const ready = db.run([{ sql: "CREATE TABLE IF NOT EXISTS said (id INTEGER PRIMARY KEY, text TEXT, at INTEGER)" }]);
export const listener = helper<{ text?: string; typed?: boolean; place?: number[] }>("dictation", (m) => {
  if (m.place) void options.set({ ...options(), place: m.place });
  if (m.text) void keep(m.text, m.typed ?? false);
});
/** 说过的字先存下来再说别的，打错地方也找得回来。 */
async function keep(text: string, typed: boolean): Promise<void> {
  if (!typed) toast(say("已复制，按 ⌘V 粘贴。要直接打出来，请给 Atlas“辅助功能”权限", "Copied. Press ⌘V to paste. To type it directly, turn on Accessibility for Atlas"));
  await ready;
  await db.run([{ sql: "INSERT INTO said (text, at) VALUES (?, ?)", params: [text, Date.now()] }, { sql: "DELETE FROM said WHERE id NOT IN (SELECT id FROM said ORDER BY id DESC LIMIT 500)" }]);
  changed.update((n) => n + 1);
}
export const now = () => ({ ...FIRST, ...options() });
export const send = () => {
  const o = now();
  return listener.send({ ...o, language: o.language || (look().chinese ? "zh-CN" : "en-US"), hints: o.hints.split(/[,，、\n]/).map((s) => s.trim()).filter(Boolean) });
};
export async function change(next: Partial<typeof FIRST>): Promise<void> {
  await options.set({ ...now(), ...next });
  await send();
}
export const spoken = () => now().language || (look().chinese ? "zh-CN" : "en-US");

export interface Said { id: number; text: string; at: number }
/** 说过的话，新的在前；又说了一句会跟着变。 */
export const saidWith = (word: string) => (changed(), ready.then(() => db.query<Said>("SELECT id, text, at FROM said ORDER BY id DESC")).then((all) => all.filter((one) => one.text.toLowerCase().includes(word.trim().toLowerCase()))));
export async function forget(id: number): Promise<void> {
  await db.run([{ sql: "DELETE FROM said WHERE id = ?", params: [id] }]);
  changed.update((n) => n + 1);
}
export async function clear(): Promise<void> {
  if ((await ask(say("删除全部记录？找不回来", "Delete everything? This can’t be undone"), [say("删除", "Delete"), say("取消", "Cancel")])) !== 0) return;
  await db.run([{ sql: "DELETE FROM said" }]);
  changed.update((n) => n + 1);
}
export const whenOf = (at: number) => new Date(at).toLocaleString([], { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
