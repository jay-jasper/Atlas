import {
  type Access, type Action, AtlasError, Choices, clipboard, type Content, files, Form, frame, handleBack, insert, List, queue, say, searchText, setChrome, setProblem,
  setting, TextField, toast, tool, widget, type WidgetRow, openWindow
} from "atlas-sdk";
import { effect, resource, signal, Storage, View } from "nsh";
import { dropEmptyLines, joinLines, linesOf, tidyJson, toMarkdown } from "./convert";
import { add, ago, byId, bytes, clear, type Filter, FILTERS, find, follow, fullText, type Item, pin, pinnedCount, prepare, recent, recognizeOne, remove, rename, tidy, trim, used, version } from "./history";
import { hasText, Icon, KIND_NAMES, Preview, thumbnail, titleOf } from "./look";
import { Board } from "./Board";
import { Library } from "./Library";

const PAUSED = "paused";
const HOUR = 3_600_000;
const paused = signal(false);
const access = signal<Access>("ok");
/** 历史为什么打不开。 */
const broken = signal("");

const apps = (id: "plainFrom" | "plainTo") => setting<string[] | undefined>(id) ?? [];
/** 按用户定的规则：从哪些应用复制的、粘到哪些应用的，总是纯文本。 */
const ruled = (content: Content, item?: Item): Content => ({
  ...content, plainIn: apps("plainTo"), plain: content.plain || (item && hasText(item) && apps("plainFrom").includes(item.source)) || undefined,
});

/** 直接粘贴；没有权限就只放进剪贴板，并说明。用过的移到最前面。 */
async function paste(wanted: Content, item?: Item): Promise<void> {
  const content = ruled(wanted, item);
  const copied = await insert(content).then((r) => r.copied, async (error: unknown) => {
    if (!(error instanceof AtlasError) || error.code !== "denied") throw error;
    await clipboard.write(content);
    return true;
  });
  const ids = item ? [item.id] : "ids" in wanted ? wanted.ids ?? [] : [];
  if (ids.length) await used(ids);
  if (copied) toast(say("Atlas 还不能替你粘贴，先复制好了，按 ⌘V", "Atlas isn’t allowed to paste for you yet. Copied, press ⌘V"));
}

async function copy(item: Item): Promise<void> {
  await clipboard.write({ id: item.id });
  await used([item.id]);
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
  const filter = signal<Filter>("all");
  const inner = signal<Inner | null>(null);
  const items = resource(() => ({ text: searchText(), kind: filter(), version: version(), byTime: frame() !== null }), ({ text, kind, byTime }) => find(text, kind, byTime));
  const pins = resource(() => ({ version: version() }), pinnedCount);
  effect(() => {
    const back = () => {
      inner.set(null);
      return true;
    };
    handleBack(inner() ? back : undefined);
  });
  const next = () => {
    filter.update((now) => FILTERS[(FILTERS.indexOf(now) + 1) % FILTERS.length]!);
  };
  const actions = (item: Item, all: Item[]): Action[] => all.length > 1 ? together(all) : [
      { title: say("粘贴", "Paste"), run: () => paste({ id: item.id }, item) },
      ...(item.kind === "image" ? [] : [{ title: say("粘贴为纯文本", "Paste as plain text"), shortcut: "shift+enter", run: () => paste({ id: item.id, plain: true }, item) }]),
      { title: say("复制", "Copy"), shortcut: "mod+enter", run: () => copy(item) },
      { title: item.pinned ? say("取消置顶", "Unpin") : say("置顶", "Pin"), shortcut: "mod+shift+p", run: () => pin(item.id, !item.pinned) },
      { title: say("改名", "Rename"), shortcut: "mod+r", run: () => inner.set({ kind: "rename", item }) },
      ...(hasText(item) ? [{ title: say("编辑后粘贴", "Edit, then paste"), shortcut: "mod+e", run: () => inner.set({ kind: "edit", item }) }] : []),
      ...conversions(item),
      { title: say("删除", "Delete"), shortcut: "ctrl+x", run: () => remove([item.id]) },
    ];
  const always = () => [{ title: say("换一种类型", "Next type"), shortcut: "mod+p", run: next }];
  const id = (item: Item) => item.id;
  const text = (item: Item) => (hasText(item) ? item.text : undefined);
  const empty = () => emptyText(searchText() !== "" || filter() !== "all");
  return (
    <If when={inner()} else={
      <If when={frame()} else={
      <List
        items={items() ?? []}
        id={id}
        title={titleOf}
        icon={(item) => <Icon item={item} />}
        preview={(item) => <Preview item={item} />}
        text={text}
        placeholder={say("找复制过的内容", "Find something you copied")}
        selectFirst={searchText() !== ""}
        multiple
        status={paused() ? say("已暂停记录", "Recording is paused") : say("剪贴板历史", "Clipboard history")}
        empty={empty()}
        header={
          <View style={{ paddingHorizontal: 12, paddingBottom: 6 }}>
            <Choices label={say("类型", "Type")} value={filter()} options={FILTERS.map((value) => ({ value, title: KIND_NAMES[value]() }))} onChange={filter.set} />
          </View>
        }
        actions={actions}
        always={always()}
      />
      }>
        <Board
          items={items() ?? []}
          loading={items() === undefined}
          id={id}
          text={text}
          actions={actions}
          always={always()}
          multiple
          selectFirst={searchText() !== ""}
          placeholder={paused() ? say("已暂停记录，打字找以前的", "Paused. Type to find older items") : say("打字就搜", "Type to search")}
          empty={empty()}
          filter={filter()}
          choose={filter.set}
          pins={pins() ?? 0}
        />
      </If>
    }>
      {(open) => (open().kind === "rename" ? <Rename item={open().item} done={() => inner.set(null)} /> : <Edit item={open().item} done={() => inner.set(null)} />)}
    </If>
  );
}

const emptyText = (filtered: boolean) =>
  broken() ? broken()
  : access() === "blocked"
    ? say("系统不让 Atlas 读剪贴板，所以没有新记录。到系统设置的“隐私与安全性 › 粘贴”里允许", "macOS doesn’t let Atlas read the clipboard, so nothing new is recorded. Allow it in System Settings › Privacy & Security › Paste")
    : filtered ? say("没有找到", "Nothing found") : say("还没有记录。复制点什么，就会出现在这里", "Nothing yet. Copy something and it shows up here");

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
      <Form><TextField testID="text" autoFocus lines={!frame() ? 16 : frame()!.shape === "bottom" ? 5 : 11} label={say("只改这一次粘贴的内容，原来的记录不变", "Changes only what you paste now. The saved item stays as it is")} value={text() ?? ""} onChange={text.set} /></Form>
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

/** 首页的卡片：最近复制的几条。 */
async function showRecent(): Promise<void> {
  const row = async (item: Item): Promise<WidgetRow> => ({
    id: item.id, title: titleOf(item).slice(0, 100), note: ago(item.at),
    ...(item.kind === "color" ? { color: item.text.trim() } : { icon: `assets/kind-${item.kind}.svg` }),
    image: item.kind === "image" ? ((await thumbnail(item.id)) ?? undefined) : undefined,
  });
  widget.set({
    rows: await Promise.all((await recent(5)).map(row)), empty: emptyText(false),
    note: paused() ? say("已暂停记录", "Paused") : say("点一下就粘贴", "Click to paste"),
  });
}
widget.onPick(async (id) => {
  await prepare();
  const item = await byId(id);
  if (item) await paste({ id }, item);
});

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
  effect(() => {
    void [version(), paused(), access(), say("zh", "en")];
    void showRecent().catch((error: unknown) => console.warn(String(error)));
  });
  setInterval(() => void showRecent().catch(() => {}), 60_000); // 右边写的是多久以前
  setInterval(() => void trim(), HOUR);
  void recognizeWhenIdle();
  follow();
}

tool(
  {
    history: { view: () => <History /> },
    library: {
      window: {
        title: () => say("剪贴板库", "Clipboard library"), width: 1120, height: 720,
        view: (input) => <Library rules={input.id === "settings"} copy={copy} together={async (items) => { await clipboard.write({ ids: inOrder(items).map((x) => x.id) }); toast(say("已复制", "Copied")); }} />,
      },
    },
    clear: { view: () => <Clear /> },
    pause: { run: togglePause },
    skip: { run: skip },
    queue: { run: startQueue },
    "paste-next": { run: pasteNext },
    "stop-queue": { run: () => queue.stop() },
  },
  () => void begin().catch((error: unknown) => {
    // 密钥不在了：数据还在，不删也不重建
    const why = /data:locked/.test(String(error)) ? say("找不到它的密钥。数据还在，没有删", "its key is missing. Your data hasn’t been deleted") : String(error);
    broken.set(say(`历史打不开，新复制的也没有记：${why}`, `Couldn’t open the history, so new copies aren’t saved: ${why}`));
    setProblem(broken());
  }),
  undefined,
  () => openWindow("library", { id: "settings" }),
);
