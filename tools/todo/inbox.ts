// 收件箱：把选中的文件、网址、文字一步收进待办，记着从哪来的，点开能回去。
import { apps, AtlasError, browser, files, openLink, say, selection, setting, toast } from "atlas-sdk";
import { inInbox, type Todo } from "./plan";
import { type From, isLink, kindOf, sorted } from "./source";
import { collect, todos } from "./store";

const missing = () => new Error(say("文件已不在这台电脑的原位置", "The file is no longer in its original location on this computer"));
/** 回到它来的地方：打开应用、网页或文件。 */
export async function openSource(t: Pick<Todo, "source">): Promise<void> {
  const kind = kindOf(t);
  if (kind === "app") {
    await apps.open(t.source.slice(4)).catch((error: unknown) => { throw error instanceof AtlasError && error.code === "gone" ? new Error(say("这台电脑上没有此应用", "That app isn’t on this computer")) : error; });
  } else if (kind === "link") await openLink(t.source);
  else {
    await files.launch(t.source).catch((error: unknown) => {
      if (!(error instanceof AtlasError)) throw error;
      // 双击就会运行的不替用户打开，给他看在哪
      if (error.detail.startsWith("program")) return reveal(t);
      throw error.code === "gone" || error.code === "denied" ? missing() : error;
    });
  }
}
export async function reveal(t: Pick<Todo, "source">): Promise<void> {
  if (!(await files.reveal(t.source))) throw missing();
}
/** 哪些文件不在了。别的电脑同步来的，这台电脑上没有交来过，也算不在。 */
export async function goneOf(all: Todo[]): Promise<Set<string>> {
  const paths = [...new Set(all.filter((t) => kindOf(t) === "file").map((t) => t.source))];
  const there = await Promise.all(paths.map((path) => files.info([path]).then(([one]) => !one?.gone, () => false)));
  return new Set(paths.filter((_, i) => !there[i]));
}
/** 正在用的应用；`page` 时再问浏览器开着哪一页。 */
async function front(page: boolean): Promise<From | null> {
  const tab = page ? await browser.tab().catch(() => null) : null;
  if (tab) return { source: tab.url, name: tab.title };
  const one = (await apps.running({ all: true })).find((app) => app.front && app.id);
  return one ? { source: `app:${one.id}`, name: one.name || one.id } : null;
}

/** 已经在收件箱里、还没处理的不再加一遍。 */
export async function take(input: { text?: string; files?: string[] }): Promise<void> {
  const given = Boolean(input.files?.length || input.text);
  const how = String(setting("source") ?? "app");
  // 问不到从哪来的，东西照样收
  const from = how === "off" || input.files?.length ? null : await front(how === "page").catch(() => null);
  const all = sorted(given ? input : await selection.read(), from?.source === "app:dev.atlas.app" ? null : from);
  if (!all.length) return toast(say("请先选中文件、网址或文字", "Select a file, link or some text first"), true);
  const keyOf = (t: { title: string; memo: string; source: string; sourceName: string }) => (kindOf(t) === "file" || isLink(t) ? t.source : `${t.title}\n${t.memo}`);
  const have = new Set(todos().filter((t) => t.done === null && inInbox(t)).map(keyOf));
  const fresh = all.filter((one) => !have.has(keyOf(one)));
  // 以后要点开它，重开以后也得认得
  const paths = all.filter((one) => kindOf(one) === "file").map((one) => one.source);
  if (paths.length) await files.remember(paths);
  await collect(fresh);
  toast(fresh.length ? say(`已添加，还有 ${have.size + fresh.length} 件待处理`, `Added. In your inbox: ${have.size + fresh.length}`) : say("已在收件箱中", "Already in your inbox"));
}
