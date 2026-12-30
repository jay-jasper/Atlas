// 对一条或几条记录能做的事。面板、小窗、大窗口和菜单栏都用这一份。
import { type Action, AtlasError, clipboard, type Content, files, insert, openLink, queue, say, setting, toast, tools } from "atlas-sdk";
import { dropEmptyLines, joinLines, linesOf, tidyJson, toMarkdown } from "./convert";
import { fullText, type Item, movePin, pin, remove, undo, used } from "./history";
import { dropKey } from "./keys";
import { hasText } from "./look";
import { flip, isOpen, isSecret } from "./secret";

const apps = (id: "plainFrom" | "plainTo") => setting<string[] | undefined>(id) ?? [];
/** 按用户定的规则：从哪些应用复制的、粘到哪些应用的，总是纯文本。 */
const ruled = (content: Content, items: Item[] = []): Content => ({
  ...content, plainIn: apps("plainTo"),
  // 图片和文件没有纯文字，混着的也不动
  plain: content.plain || (items.length > 0 && items.every((one) => hasText(one) && (setting("plainAll") === true || apps("plainFrom").includes(one.source)))) || undefined,
});

/** 直接粘贴；没有权限就只放进剪贴板，并说明。用过的移到最前面。 */
export async function paste(wanted: Content, item?: Item, together: Item[] = item ? [item] : []): Promise<void> {
  const content = ruled(wanted, together);
  const copied = await insert(content).then((r) => r.copied, async (error: unknown) => {
    if (!(error instanceof AtlasError) || error.code !== "denied") throw error;
    await clipboard.write(content);
    return true;
  });
  const ids = item ? [item.id] : "ids" in wanted ? wanted.ids ?? [] : [];
  if (ids.length) await used(ids);
  if (copied) toast(say("没有粘贴进去，已经复制好了，按 ⌘V", "It wasn’t pasted. Copied, press ⌘V"));
}

const copied = () => toast(say("已复制", "Copied"));
async function copy(item: Item): Promise<void> {
  await clipboard.write({ id: item.id });
  await used([item.id]);
  copied();
}

/** 先复制的排前面。 */
export const inOrder = (items: Item[]) => [...items].sort((a, b) => a.at - b.at);
const enqueue = (contents: Content[]) => queue.start(contents);

const web = (item: Item) => /^(https?:\/\/|mailto:)/i.test(item.text.trim());
export async function openIt(item: Item): Promise<void> {
  // Atlas 只认小写的开头
  const link = (await fullText(item.id)).trim().replace(/^\w+:/, (start) => start.toLowerCase());
  if (!(await openLink(link))) toast(say("这个链接打不开", "Couldn’t open this link"), true);
}
export async function reveal(path?: string): Promise<void> {
  if (!path || !(await files.reveal(path))) toast(say("原文件已不在", "The file is gone"), true);
}

/** 粘贴前能换成的样子。换不了的说明原因。 */
function conversions(item: Item): Deed[] {
  const convert = (title: string, change: (text: string) => string | null, failed = "") => ({
    title,
    run: async () => {
      const text = change(await fullText(item.id));
      if (text === null) return toast(failed, true);
      await paste({ text }, item);
    },
  });
  if (item.kind === "image") {
    return [
      { title: say("粘贴成 PNG", "Paste as PNG"), run: () => paste({ id: item.id, png: true }, item) },
      ...(item.ocr ? [
        { title: say("复制图里的文字", "Copy text in the image"), shortcut: "mod+t", run: async () => { await clipboard.write({ text: await fullText(item.id) }); copied(); } },
        { title: say("粘贴图里的文字", "Paste text in the image"), run: async () => paste({ text: await fullText(item.id) }, item) },
      ] : []),
      { title: say("存成文件", "Save as file"), run: () => clipboard.save(item.id, item.name || say("图片", "Image")) },
    ];
  }
  if (!hasText(item)) return [];
  return [
    {
      title: say("粘贴成 Markdown", "Paste as Markdown"),
      run: async () => {
        const html = await clipboard.html(item.id);
        await paste({ text: html ? toMarkdown(html) : await fullText(item.id) }, item);
      },
    },
    convert(say("整理 JSON 再粘贴", "Tidy JSON and paste"), tidyJson, say("这不是 JSON", "This isn’t JSON")),
    convert(say("转成大写再粘贴", "Paste in uppercase"), (t) => t.toUpperCase()),
    convert(say("转成小写再粘贴", "Paste in lowercase"), (t) => t.toLowerCase()),
    convert(say("合并成一行再粘贴", "Join lines and paste"), joinLines),
    convert(say("去掉空行再粘贴", "Remove empty lines and paste"), dropEmptyLines),
    ...(item.text.trim().includes("\n") ? [{ title: say("按行拆开，一行一行粘贴", "Paste line by line"), run: async () => enqueue(linesOf(await fullText(item.id)).map((text) => ({ text }))) }] : []),
    { title: say("存成文件", "Save as file"), run: async () => files.save(`${item.name || say("文字", "Text")}.txt`, await fullText(item.id)) },
  ];
}

/** `part` 是在菜单里分到哪一段。 */
export type Deed = Action & { part?: "use" | "keep" | "drop" };
/** 要换个界面才能做的，由各个窗口自己接。 */
export interface Ways {
  rename: (item: Item) => void;
  edit: (item: Item) => void;
  group: (items: Item[]) => void;
}
const gather = (all: Item[], ways: Ways): Deed => ({ title: say("放进分组", "Add to a group"), shortcut: "mod+g", part: "keep", run: () => ways.group(all) });
/** 刚删了东西时才有。 */
export const undoDeed = (): Deed => ({ title: say("撤销删除", "Undo delete"), shortcut: "mod+z", run: undo });
/** 按回车做第一件。选了几条就是对这几条一起做，照给的先后。 */
export function deedsFor(item: Item, all: Item[], ways: Ways): Deed[] {
  if (all.length > 1) {
    const ids = all.map((x) => x.id);
    return [
      { title: say(`合并粘贴 ${all.length} 条`, `Paste ${all.length} together`), run: () => paste({ ids }, undefined, all) },
      { title: say("按顺序一条一条粘贴", "Paste one by one"), shortcut: "shift+enter", run: () => enqueue(all.map((x) => ruled({ id: x.id }, [x]))) },
      { title: say("合并复制", "Copy together"), shortcut: "mod+enter", run: async () => { await clipboard.write({ ids }); copied(); } },
      gather(all, ways),
      { title: say(`删除 ${all.length} 条`, `Delete ${all.length}`), shortcut: "ctrl+x", part: "drop", run: () => remove(ids) },
    ];
  }
  return [
    { title: say("粘贴", "Paste"), run: () => paste({ id: item.id }, item) },
    ...(item.kind === "image" ? [] : [{ title: say("粘贴为纯文本", "Paste as plain text"), shortcut: "shift+enter", run: () => paste({ id: item.id, plain: true }, item) }]),
    { title: say("复制", "Copy"), shortcut: "mod+enter", run: () => copy(item) },
    ...(item.kind === "link" && web(item) ? [{ title: say("打开链接", "Open link"), shortcut: "mod+o", run: () => openIt(item) }] : []),
    ...(item.kind === "file" ? [{ title: say("在访达里显示", "Show in Finder"), shortcut: "mod+o", run: async () => reveal((await clipboard.files(item.id)).find((one) => one.exists)?.path) }] : []),
    { title: item.pinned ? say("取消置顶", "Unpin") : say("置顶", "Pin"), shortcut: "mod+shift+p", part: "keep", run: async () => { if (item.pinned) await dropKey(item.id); await pin(item.id, !item.pinned); } },
    ...(item.pinned ? [
      { title: say("在置顶里往前挪", "Move up in Pinned"), shortcut: "mod+alt+up", part: "keep" as const, run: () => movePin(item.id, -1) },
      { title: say("在置顶里往后挪", "Move down in Pinned"), shortcut: "mod+alt+down", part: "keep" as const, run: () => movePin(item.id, 1) },
    ] : []),
    gather(all, ways),
    { title: say("改名", "Rename"), shortcut: "mod+r", part: "keep", run: () => ways.rename(item) },
    ...(hasText(item) && isSecret(item.text) ? [{ title: isOpen(item.id) ? say("打码显示", "Hide the secret") : say("显示完整内容", "Show the secret"), part: "keep" as const, run: () => flip(item.id) }] : []),
    ...(hasText(item) ? [{ title: say("编辑后粘贴", "Edit, then paste"), shortcut: "mod+e", part: "use" as const, run: () => ways.edit(item) }] : []),
    ...conversions(item).map((one) => ({ ...one, part: "use" as const })),
    { title: say("删除", "Delete"), shortcut: "ctrl+x", part: "drop", run: () => remove([item.id]) },
  ];
}

const SNIPPET = "atlas.snippets/new";
const CHAT = "atlas.chat/chat";
/** 面板和小窗的 ⌘K 里 Atlas 自己会列这两件，只有大窗口要加上。 */
export const toSnippet = (item: Item): Deed => ({
  title: say("存成文字片段", "Save as a snippet"), part: "keep",
  run: async () => { if (!(await tools.open(SNIPPET, { text: await fullText(item.id) }))) toast(say("没有装“文字片段”，或者停用了", "Snippets isn’t installed, or it’s turned off"), true); },
});
export const toAi = (item: Item): Deed => ({
  title: say("拿它问 AI", "Ask AI about it"), part: "use",
  run: async () => { if (!(await tools.open(CHAT, { text: await fullText(item.id) }))) toast(say("没有装“AI 对话”，或者停用了", "AI chat isn’t installed, or it’s turned off"), true); },
});
