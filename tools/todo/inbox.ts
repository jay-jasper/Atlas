// 收件箱：把选中的文件、网址、文字一步收进待办，记着从哪来的，点开能回去。
import { program, say, selection, setting, toast } from "atlas-sdk";
import { inInbox, type Todo } from "./plan";
import { type From, isLink, kindOf, sorted } from "./source";
import { collect, todos } from "./store";

export const openSource = (t: Pick<Todo, "source">) => program.json("todo", ["open", t.source]);
export const reveal = (t: Pick<Todo, "source">) => program.json("todo", ["reveal", t.source]);
/** 哪些文件不在了。没有文件就不去启动程序。 */
export async function goneOf(all: Todo[]): Promise<Set<string>> {
  const paths = all.filter((t) => kindOf(t) === "file").map((t) => t.source);
  return new Set(paths.length ? await program.json<string[]>("todo", ["gone"], { input: JSON.stringify(paths) }) : []);
}

/** 已经在收件箱里、还没处理的不再加一遍。 */
export async function take(input: { text?: string; files?: string[] }): Promise<void> {
  const given = Boolean(input.files?.length || input.text);
  const how = String(setting("source") ?? "app");
  // 问不到从哪来的，东西照样收
  const from = how === "off" || input.files?.length ? null : await program.json<From | null>("todo", ["front", how]).catch(() => null);
  const all = sorted(given ? input : await selection.read(), from?.source === "app:dev.atlas.app" ? null : from);
  if (!all.length) return toast(say("先选中文件、网址或文字", "Select a file, link or some text first"), true);
  const keyOf = (t: { title: string; memo: string; source: string; sourceName: string }) => (kindOf(t) === "file" || isLink(t) ? t.source : `${t.title}\n${t.memo}`);
  const have = new Set(todos().filter((t) => t.done === null && inInbox(t)).map(keyOf));
  const fresh = all.filter((one) => !have.has(keyOf(one)));
  await collect(fresh);
  toast(fresh.length ? say(`收进来了，还有 ${have.size + fresh.length} 件没处理`, `Added. ${have.size + fresh.length} to go`) : say("已经在收件箱里了", "Already in your inbox"));
}
