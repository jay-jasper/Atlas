import {
  type Access, type Action, AtlasError, Choices, clipboard, colors, type Content, files, Form, handleBack, insert, List, queue, say, searchText, setChrome, setProblem,
  setting, TextField, toast, tool,
} from "atlas-sdk";
import { effect, Image, resource, Scroll, signal, Storage, Text, View } from "nsh";
import fileIcon from "./assets/kind-file.svg";
import imageIcon from "./assets/kind-image.svg";
import linkIcon from "./assets/kind-link.svg";
import textIcon from "./assets/kind-text.svg";
import { dropEmptyLines, joinLines, linesOf, tidyJson, toMarkdown } from "./convert";
import { add, ago, bytes, clear, find, follow, fullText, type Item, type Kind, KINDS, pin, prepare, recognizeOne, remove, rename, tidy, trim, used, version } from "./history";

const PAUSED = "paused";
const HOUR = 3_600_000;
const paused = signal(false);
const access = signal<Access>("ok");

const KIND_NAMES: Record<Kind | "all", () => string> = {
  all: () => say("全部", "All"), text: () => say("文字", "Text"), link: () => say("链接", "Links"), color: () => say("颜色", "Colors"),
  image: () => say("图片", "Images"), file: () => say("文件", "Files"),
};
const titleOf = (item: Item) => {
  if (item.name) return item.name;
  if (item.kind === "image") return say(`图片 ${item.width ?? "?"} × ${item.height ?? "?"}`, `Image ${item.width ?? "?"} × ${item.height ?? "?"}`);
  if (item.kind === "file") {
    const names = item.text.split("\n").map((path) => path.split("/").pop() ?? path);
    return names.length > 1 ? say(`${names[0]} 等 ${names.length} 个文件`, `${names[0]} and ${names.length - 1} more`) : names[0]!;
  }
  return item.text.trim().replace(/\s+/g, " ");
};
const hasText = (item: Item) => item.kind !== "image" && item.kind !== "file";

const apps = (id: "plainFrom" | "plainTo") => setting<string[] | undefined>(id) ?? [];
/** 按用户定的规则：从哪些应用复制的、粘到哪些应用的，总是纯文本。 */
const ruled = (content: Content, item?: Item): Content => ({
  ...content, plainIn: apps("plainTo"), plain: content.plain || (item && hasText(item) && apps("plainFrom").includes(item.source)) || undefined,
});

/** 粘贴；没有权限就只放进剪贴板，并说明。 */
async function paste(wanted: Content, item?: Item): Promise<void> {
  const content = ruled(wanted, item);
  const copied = await insert(content).then((r) => r.copied, async (error: unknown) => {
    if (!(error instanceof AtlasError) || error.code !== "denied") throw error;
    await clipboard.write(content);
    return true;
  });
  if (copied) toast(say("已复制，按 ⌘V 粘贴", "Copied. Press ⌘V to paste"));
  if (item) await used(item.id);
}

async function copy(item: Item): Promise<void> {
  await clipboard.write({ id: item.id });
  await used(item.id);
  toast(say("已复制", "Copied"));
}

/** 先复制的排前面。 */
const inOrder = (items: Item[]) => [...items].sort((a, b) => a.at - b.at);
const enqueue = (contents: Content[]) => queue.start(contents);

/** 粘贴前能换成的样子。换不了的说明原因。 */
function conversions(item: Item): Action[] {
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
        { title: say("复制图里的文字", "Copy text in the image"), shortcut: "mod+t", run: async () => { await clipboard.write({ text: await fullText(item.id) }); toast(say("已复制", "Copied")); } },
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

/** 选了几条时能做的。 */
const together = (all: Item[]): Action[] => [
  { title: say(`合并粘贴 ${all.length} 条`, `Paste ${all.length} together`), run: () => paste({ ids: inOrder(all).map((x) => x.id) }) },
  { title: say("按顺序一条一条粘贴", "Paste one by one"), shortcut: "shift+enter", run: () => enqueue(inOrder(all).map((x) => ruled({ id: x.id }, x))) },
  { title: say("合并复制", "Copy together"), shortcut: "mod+enter", run: async () => { await clipboard.write({ ids: inOrder(all).map((x) => x.id) }); toast(say("已复制", "Copied")); } },
  { title: say(`删除 ${all.length} 条`, `Delete ${all.length}`), shortcut: "ctrl+x", run: () => remove(all.map((x) => x.id)) },
];

type Inner = { kind: "rename" | "edit"; item: Item };

function History() {
  const filter = signal<Kind | "all">("all");
  const inner = signal<Inner | null>(null);
  const items = resource(() => ({ text: searchText(), kind: filter(), version: version() }), ({ text, kind }) => find(text, kind));
  effect(() => {
    const back = () => {
      inner.set(null);
      return true;
    };
    handleBack(inner() ? back : undefined);
  });
  const next = () => {
    const all = ["all", ...KINDS] as const;
    filter.update((now) => all[(all.indexOf(now) + 1) % all.length]!);
  };
  return (
    <If when={inner()} else={
      <List
        items={items() ?? []}
        id={(item) => item.id}
        title={titleOf}
        icon={(item) => <Icon item={item} />}
        preview={(item) => <Preview item={item} />}
        text={(item) => (hasText(item) ? item.text : undefined)}
        placeholder={say("找复制过的内容", "Find something you copied")}
        selectFirst={searchText() !== ""}
        multiple
        status={paused() ? say("已暂停记录", "Recording is paused") : say("剪贴板历史", "Clipboard history")}
        empty={emptyText(searchText() !== "" || filter() !== "all")}
        header={
          <View style={{ paddingHorizontal: 12, paddingBottom: 6 }}>
            <Choices label={say("类型", "Type")} value={filter()} options={(["all", ...KINDS] as const).map((value) => ({ value, title: KIND_NAMES[value]() }))} onChange={filter.set} />
          </View>
        }
        actions={(item, all) => all.length > 1 ? together(all) : [
          { title: say("粘贴", "Paste"), run: () => paste({ id: item.id }, item) },
          ...(item.kind === "image" ? [] : [{ title: say("粘贴为纯文本", "Paste as plain text"), shortcut: "shift+enter", run: () => paste({ id: item.id, plain: true }, item) }]),
          { title: say("复制", "Copy"), shortcut: "mod+enter", run: () => copy(item) },
          { title: item.pinned ? say("取消置顶", "Unpin") : say("置顶", "Pin"), shortcut: "mod+shift+p", run: () => pin(item.id, !item.pinned) },
          { title: say("改名", "Rename"), shortcut: "mod+r", run: () => inner.set({ kind: "rename", item }) },
          ...(hasText(item) ? [{ title: say("编辑后粘贴", "Edit, then paste"), shortcut: "mod+e", run: () => inner.set({ kind: "edit", item }) }] : []),
          ...conversions(item),
          { title: say("删除", "Delete"), shortcut: "ctrl+x", run: () => remove([item.id]) },
        ]}
        always={[{ title: say("换一种类型", "Next type"), shortcut: "mod+p", run: next }]}
      />
    }>
      {(open) => (open().kind === "rename" ? <Rename item={open().item} done={() => inner.set(null)} /> : <Edit item={open().item} done={() => inner.set(null)} />)}
    </If>
  );
}

const emptyText = (filtered: boolean) =>
  access() === "blocked"
    ? say("系统不让 Atlas 读剪贴板，所以没有新记录。到系统设置的“隐私与安全性 › 粘贴”里允许", "macOS doesn’t let Atlas read the clipboard, so nothing new is recorded. Allow it in System Settings › Privacy & Security › Paste")
    : filtered ? say("没有找到", "Nothing found") : say("还没有记录。复制点什么，就会出现在这里", "Nothing yet. Copy something and it shows up here");

const thumbnails = new Map<string, string>();
function Icon(props: { item: Item }) {
  const { item } = props;
  if (item.kind === "color") return <View style={{ width: 28, height: 28, borderRadius: 7, borderWidth: 1, borderColor: colors().selected, backgroundColor: item.text.trim() }} />;
  const picture = resource(async () => {
    if (item.kind !== "image") return null;
    const found = thumbnails.get(item.id) ?? (await clipboard.image(item.id, 56));
    if (found) thumbnails.set(item.id, found);
    if (thumbnails.size > 200) thumbnails.delete(thumbnails.keys().next().value!);
    return found;
  });
  const plain = { text: textIcon, link: linkIcon, image: imageIcon, file: fileIcon }[item.kind as Exclude<Kind, "color">];
  return (
    <View style={{ width: 28, height: 28, alignItems: "center", justifyContent: "center" }}>
      <If when={picture()} else={<Image src={plain} style={{ width: 20, height: 20, tintColor: colors().sub }} />}>
        {(src) => <Image src={src()} style={{ width: 28, height: 28, borderRadius: 5, objectFit: "cover" }} />}
      </If>
    </View>
  );
}

const SHOWN = 20_000;
function Preview(props: { item: Item }) {
  const { item } = props;
  // 图片是认出来的字
  const text = resource(() => (item.kind === "file" ? "" : fullText(item.id)));
  const picture = resource(() => (item.kind === "image" ? clipboard.image(item.id, 1200) : null));
  const files = resource(() => (item.kind === "file" ? clipboard.files(item.id) : []));
  const facts = () => {
    const length = text()?.length ?? 0;
    const size = hasText(item) ? say(`${length} 个字`, `${length} characters`) : bytes(item.size);
    return [item.pinned ? say("置顶", "Pinned") : "", item.sourceName, ago(item.at), size].filter(Boolean).join("，");
  };
  return (
    <View style={{ flex: 1, gap: 12 }}>
      <Scroll style={{ flex: 1 }}>
        <If when={item.kind === "color"}>
          <View style={{ height: 120, marginBottom: 12, borderRadius: 12, borderWidth: 1, borderColor: colors().selected, backgroundColor: item.text.trim() }} />
        </If>
        <If when={picture()}>{(src) => <Image src={src()} style={{ width: 388, height: 300, objectFit: "contain" }} />}</If>
        <Each of={files() ?? []} key={(f) => f.path}>
          {(file) => (
            <View style={{ paddingVertical: 4 }}>
              <Text style={{ fontSize: 13, color: colors().text }}>{file().path}</Text>
              <If when={!file().exists}><Text style={{ fontSize: 12, color: colors().sub }}>{say("原文件已不在", "The file is gone")}</Text></If>
            </View>
          )}
        </Each>
        <Text style={{ fontSize: 13, lineHeight: 20, color: colors().text }}>{(text() ?? "").slice(0, SHOWN)}</Text>
      </Scroll>
      <Text style={{ numberOfLines: 1, fontSize: 12, color: colors().sub }}>{facts()}</Text>
    </View>
  );
}

function Rename(props: { item: Item; done: () => void }) {
  const name = signal(props.item.name);
  const save = async () => {
    await rename(props.item, name());
    props.done();
  };
  effect(() => {
    setChrome({ title: say("改名", "Rename"), search: false, unsaved: name() !== props.item.name, actions: [{ title: say("保存", "Save"), shortcut: "enter", run: save }] });
  });
  return <Form><TextField testID="name" autoFocus label={say("名字", "Name")} note={say("留空就显示内容", "Leave it empty to show the content")} value={name()} onChange={name.set} /></Form>;
}

function Edit(props: { item: Item; done: () => void }) {
  const text = signal<string | null>(null);
  void fullText(props.item.id).then((full) => text.set(full));
  effect(() => {
    const now = text();
    setChrome({
      title: say("编辑后粘贴", "Edit, then paste"), search: false, unsaved: now !== null,
      actions: now === null ? [] : [
        { title: say("粘贴", "Paste"), shortcut: "mod+enter", run: () => { props.done(); return paste({ text: now }); } },
        { title: say("只复制", "Copy only"), run: async () => { await clipboard.write({ text: now }); props.done(); toast(say("已复制", "Copied")); } },
      ],
    });
  });
  return (
    <If when={text() !== null}>
      <Form><TextField testID="text" autoFocus lines={16} label={say("只改这一次粘贴的内容，原来的记录不变", "Changes only what you paste now. The saved item stays as it is")} value={text() ?? ""} onChange={text.set} /></Form>
    </If>
  );
}

const RANGES: { minutes: number | null; zh: string; en: string }[] = [
  { minutes: 5, zh: "最近 5 分钟", en: "Last 5 minutes" }, { minutes: 30, zh: "最近 30 分钟", en: "Last 30 minutes" }, { minutes: 60, zh: "最近 1 小时", en: "Last hour" },
  { minutes: 1440, zh: "最近 1 天", en: "Last day" }, { minutes: null, zh: "全部，包括置顶的", en: "Everything, including pinned" },
];
function Clear() {
  const sure = signal<string | null>(null);
  return (
    <List
      items={RANGES.filter((r) => say(r.zh, r.en).toLowerCase().includes(searchText().toLowerCase()))}
      id={(range) => range.en}
      title={(range) => (sure() === range.en ? say(`再按一次，删除${range.zh}`, `Press again to delete: ${range.en}`) : say(range.zh, range.en))}
      selectFirst={searchText() !== ""}
      placeholder={say("删除哪段时间的记录", "Which items to delete")}
      empty={say("没有找到", "Nothing found")}
      actions={(range) => [{
        title: say("删除", "Delete"),
        run: async () => {
          // 删了找不回来，全部删除要按两次
          if (range.minutes === null && sure() !== range.en) return void sure.set(range.en);
          sure.set(null);
          const count = await clear(range.minutes);
          toast(say(`已删除 ${count} 条`, `Deleted ${count} items`));
        },
      }]}
    />
  );
}

async function togglePause(): Promise<void> {
  paused.update((on) => !on);
  await Storage.setItem(PAUSED, paused() ? "yes" : "no");
  toast(paused() ? say("已暂停记录剪贴板", "Clipboard recording paused") : say("继续记录剪贴板", "Clipboard recording resumed"));
}

async function skip(): Promise<void> {
  await clipboard.skipNext();
  toast(say("下一次复制的不记", "The next copy won’t be recorded"));
}

async function startQueue(): Promise<void> {
  if (paused()) return toast(say("已暂停记录，先继续记录才能排队", "Recording is paused. Resume it to queue copies"), true);
  await queue.start([], true);
}

async function pasteNext(): Promise<void> {
  await queue.next().catch((error: unknown) => {
    if (error instanceof AtlasError && error.code !== "failed") throw error;
    toast(say("没有在排队的内容", "Nothing is queued"));
  });
}

/** 没人用电脑时，一张一张认图片里的字。 */
async function recognizeWhenIdle(): Promise<void> {
  const state = setting("ocr") === false ? "none" : await recognizeOne().catch(() => "none" as const);
  setTimeout(() => void recognizeWhenIdle(), state === "done" ? 500 : 30_000);
}

async function begin(): Promise<void> {
  await prepare();
  await tidy();
  paused.set((await Storage.getItem(PAUSED)) === "yes");
  // 按复制的先后一条一条记
  let last: Promise<unknown> = Promise.resolve();
  clipboard.onChanged((copied) => {
    last = last.then(() => add(copied)).catch((error: unknown) => setProblem(String(error)));
  });
  clipboard.onTooBig((size) => toast(say(`刚复制的有 ${bytes(size)}，太大了，没有记`, `That copy is ${bytes(size)}, too large to record`)));
  clipboard.onFailed((error) => setProblem(say(`存不进去：${error}`, `Couldn’t save: ${error}`)));
  effect(() => {
    const rules = { paused: paused(), remote: setting<boolean>("remote") ?? false, ignore: setting<string[] | undefined>("ignore") ?? [] };
    void clipboard.watch(rules).then((result) => {
      access.set(result.access);
      setProblem(
        result.access === "ok" ? null
        : result.access === "ask" ? say("系统每次读剪贴板都会问。到“隐私与安全性 › 粘贴”里改成始终允许", "macOS asks every time. Set it to always allow in Privacy & Security › Paste")
        : say("系统不让 Atlas 读剪贴板，所以没有新记录", "macOS doesn’t let Atlas read the clipboard, so nothing new is recorded"),
      );
    }, (error: unknown) => console.warn(String(error)));
  });
  effect(() => {
    // 改了保留时间，马上按新的来
    void [setting("keep"), setting("limit")];
    void trim();
  });
  setInterval(() => void trim(), HOUR);
  void recognizeWhenIdle();
  follow();
}

tool(
  {
    history: { view: () => <History /> },
    clear: { view: () => <Clear /> },
    pause: { run: togglePause },
    skip: { run: skip },
    queue: { run: startQueue },
    "paste-next": { run: pasteNext },
    "stop-queue": { run: () => queue.stop() },
  },
  () => void begin().catch((error: unknown) => setProblem(say(`历史打不开：${String(error)}`, `Couldn’t open the history: ${String(error)}`))),
);
