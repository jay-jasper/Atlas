import {
  type Access, AtlasError, Choices, clipboard, Form, frame, handleBack, List, menuBar, openWindow, queue, say, searchText, setChrome, setProblem,
  setSearchText, setting, TextField, toast, tool, widget, type WidgetRow,
} from "atlas-sdk";
import { cleanup, effect, linkedSignal, resource, signal, Storage, View } from "nsh";
import "./abilities";
import { deedsFor, inOrder, paste, undoDeed } from "./actions";
import { Board } from "./Board";
import { Glance } from "./Glance";
import {
  addGroup, ago, byId, bytes, clear, FILTERS, find, follow, fullText, type Group, groups, type Item, narrowed, PAGE, pinnedCount, prepare, putIn, recent, record, recognizeOne, rename, type Scope, sources,
  settle, tidy, trim, undoable, version, type When, WHENS,
} from "./history";
import { pasteKept, renameKey } from "./keys";
import { Library } from "./Library";
import { hasText, Icon, KIND_NAMES, Preview, seen, thumbnail, titleOf, WHEN_NAMES } from "./look";

const PAUSED = "paused";
const HOUR = 3_600_000;
const paused = signal(false);
const access = signal<Access>("ok");
/** 历史为什么打不开。 */
const broken = signal("");

type Inner = { kind: "rename" | "edit"; item: Item } | { kind: "group"; items: Item[] };
/** 面板的列表没有“滚到底”的消息，一次多读一些。 */
const IN_PANEL = 2000; // shortcut: 面板里最多翻到 2000 条，SDK 的 `List` 能说滚到底了再改成一批批读

function History() {
  const scope = signal<Scope>({ kind: "all" });
  const inner = signal<Inner | null>(null);
  /** 换了找什么，又从第一批开始。 */
  const limit = linkedSignal<number>(() => (void [searchText(), scope()], frame() ? PAGE : IN_PANEL));
  const found = resource(() => ({ text: searchText(), scope: scope(), limit: limit(), version: version(), byTime: frame() !== null }), (q) => find(q.text, q.scope, q.byTime, q.limit));
  const items = () => found()?.items;
  const more = () => {
    if ((found()?.total ?? 0) > (items()?.length ?? 0) && limit() <= (items()?.length ?? 0)) limit.update((n) => n + PAGE);
  };
  const pins = resource(() => ({ version: version() }), pinnedCount);
  const places = resource(() => ({ version: version() }), async () => ({ sources: await sources(), groups: await groups() }));
  effect(() => {
    const back = () => {
      inner.set(null);
      return true;
    };
    handleBack(inner() ? back : undefined);
  });
  const next = () => {
    scope.update((now) => ({ ...now, kind: FILTERS[(FILTERS.indexOf(now.kind) + 1) % FILTERS.length]! }));
  };
  const ways = {
    rename: (item: Item) => inner.set({ kind: "rename", item }),
    edit: (item: Item) => inner.set({ kind: "edit", item }),
    group: (all: Item[]) => inner.set({ kind: "group", items: all }),
  };
  const actions = (item: Item, all: Item[]) => deedsFor(item, inOrder(all), ways);
  const always = () => [...(undoable() ? [undoDeed()] : []), { title: say("切换类型", "Next type"), shortcut: "mod+p", run: next }];
  const id = (item: Item) => item.id;
  /** 列表里只有开头 300 个字，长的另读一次，交给别的工具时才完整。 */
  const whole = signal<{ id: string; text: string } | null>(null);
  const text = (item: Item) => {
    if (!hasText(item)) return undefined;
    if (item.text.length < 300) return item.text;
    if (whole()?.id === item.id) return whole()!.text;
    void fullText(item.id).then((full) => whole.set({ id: item.id, text: full }));
    return undefined;
  };
  const empty = () => emptyText(searchText() !== "" || narrowed(scope()).length > 0);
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
        placeholder={say("搜索复制过的内容", "Search what you’ve copied")}
        selectFirst={searchText() !== ""}
        multiple
        status={paused() ? say("已暂停记录", "Recording is paused") : say("剪贴板历史", "Clipboard history")}
        empty={empty()}
        header={
          <View style={{ paddingHorizontal: 12, paddingBottom: 6, flexDirection: "row", gap: 8 }}>
            <Choices label={say("类型", "Type")} value={scope().kind} options={FILTERS.map((value) => ({ value, title: KIND_NAMES[value]() }))} onChange={(kind) => scope.update((now) => ({ ...now, kind }))} />
            <Choices label={say("时间", "When")} value={scope().when ?? ANY} options={[{ value: ANY, title: say("不限时间", "Any time") }, ...WHENS.map((value) => ({ value, title: WHEN_NAMES[value]() }))]} onChange={(when) => scope.update((now) => ({ ...now, when: when === ANY ? undefined : (when as When) }))} />
            <If when={places()?.sources.length}><Choices label={say("来源", "Copied from")} value={scope().source ?? ANY} options={[{ value: ANY, title: say("所有应用", "All apps") }, ...places()!.sources.map((one) => ({ value: one.source, title: one.name || say("未知", "Unknown") }))]} onChange={(source) => scope.update((now) => ({ ...now, source: source === ANY ? undefined : source }))} /></If>
            <If when={places()?.groups.length}><Choices label={say("分组", "Group")} value={scope().group ?? ANY} options={[{ value: ANY, title: say("所有分组", "All groups") }, ...places()!.groups.map((one) => ({ value: one.id, title: one.name }))]} onChange={(group) => scope.update((now) => ({ ...now, group: group === ANY ? undefined : group }))} /></If>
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
          placeholder={paused() ? say("已暂停记录，可输入文字搜索以前的内容", "Paused. Type to find older items") : say("输入即可搜索", "Type to search")}
          empty={empty()}
          scope={scope()}
          choose={scope.set}
          sources={places()?.sources ?? []}
          groups={places()?.groups ?? []}
          more={more}
          pins={pins() ?? 0}
        />
      </If>
    }>
      {(open) => {
        const now = open();
        const done = () => inner.set(null);
        if (now.kind === "group") return <Gather items={now.items} groups={places()?.groups ?? []} done={done} />;
        return now.kind === "rename" ? <Rename item={now.item} done={done} /> : <Edit item={now.item} done={done} />;
      }}
    </If>
  );
}
const ANY = "\u0000";

/** 放进哪个分组。在搜索框里打一个新名字就是新建。 */
function Gather(props: { items: Item[]; groups: Group[]; done: () => void }) {
  const before = searchText();
  setSearchText("");
  cleanup(() => setSearchText(before));
  const ids = props.items.map((one) => one.id);
  const typed = () => searchText().trim();
  const inside = props.items.some((one) => one.group);
  const list = () => [
    ...props.groups.filter((one) => one.name.toLowerCase().includes(typed().toLowerCase())).map(({ id, name, n }) => ({ id, name, note: say(`${n} 条`, `${n}`) })),
    ...(typed() && !props.groups.some((one) => one.name === typed()) ? [{ id: NEW, name: say(`新建“${typed()}”`, `New group “${typed()}”`), note: "" }] : []),
    ...(!typed() && inside ? [{ id: "", name: say("从分组中移除", "Remove from group"), note: "" }] : []),
  ];
  return (
    <List
      items={list()}
      id={(one) => one.id}
      title={(one) => one.name}
      detail={(one) => one.note}
      selectFirst={typed() !== ""}
      placeholder={say("搜索分组，或输入新名称", "Search groups, or type a new name")}
      status={say("添加到分组", "Add to group")}
      empty={say("还没有分组。输入名称后按回车新建", "No groups yet. Type a name and press Return to create one")}
      actions={(one) => [{ title: say("添加", "Add"), run: async () => {
        if (one.id === NEW) await addGroup(typed(), ids);
        else await putIn(ids, one.id);
        props.done();
      } }]}
    />
  );
}
const NEW = "\u0000new";

const emptyText = (filtered: boolean) =>
  broken() ? broken()
  : access() === "blocked"
    ? say("系统未允许 Atlas 读取剪贴板，因此没有新记录。请在“系统设置 › 隐私与安全性 › 粘贴”中允许", "macOS doesn’t let Atlas read the clipboard, so nothing new is recorded. Allow it in System Settings › Privacy & Security › Paste")
    : filtered ? say("没有找到", "Nothing found") : say("在其他应用中复制文字后，会显示在这里", "Copy some text in another app and it appears here");

function Rename(props: { item: Item; done: () => void }) {
  const name = signal(props.item.name);
  const save = async () => {
    await rename(props.item, name());
    await renameKey({ ...props.item, name: name().trim() });
    props.done();
  };
  effect(() => {
    setChrome({ title: say("重命名", "Rename"), search: false, unsaved: name() !== props.item.name, actions: [{ title: say("保存", "Save"), shortcut: "enter", run: save }] });
  });
  return <Form><TextField testID="name" autoFocus label={say("名称", "Name")} note={say("留空则显示内容", "Leave it empty to show the content")} value={name()} onChange={name.set} /></Form>;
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
        { title: say("仅复制", "Copy only"), run: async () => { await clipboard.write({ text: now }); props.done(); toast(say("已复制", "Copied")); } },
      ],
    });
  });
  return (
    <If when={text() !== null}>
      <Form><TextField testID="text" autoFocus lines={!frame() ? 16 : frame()!.shape === "bottom" ? 5 : 11} label={say("仅更改本次粘贴的内容，原记录不变", "Changes only what you paste now. The saved item stays as it is")} value={text() ?? ""} onChange={text.set} /></Form>
    </If>
  );
}

const RANGES: { minutes: number | null; all?: boolean; zh: string; en: string }[] = [
  { minutes: 5, zh: "最近 5 分钟", en: "Last 5 minutes" }, { minutes: 30, zh: "最近 30 分钟", en: "Last 30 minutes" }, { minutes: 60, zh: "最近 1 小时", en: "Last hour" },
  { minutes: 1440, zh: "最近 1 天", en: "Last day" }, { minutes: null, zh: "全部，保留特意留存的", en: "Everything except items you’ve kept" },
  { minutes: null, all: true, zh: "全部，包括特意留存的", en: "Everything, including items you’ve kept" },
];
function Clear() {
  const sure = signal<string | null>(null);
  return (
    <List
      items={RANGES.filter((r) => say(r.zh, r.en).toLowerCase().includes(searchText().toLowerCase()))}
      id={(range) => range.en}
      title={(range) => (sure() === range.en ? say(`再按一次，删除${range.zh}`, `Press again to delete: ${range.en}`) : say(range.zh, range.en))}
      detail={(range) => (range.all ? say("包括已置顶、已分组和已命名的内容", "Includes pinned, grouped and named items") : say("保留已置顶、已分组和已命名的内容", "Keeps pinned, grouped and named items"))}
      selectFirst={searchText() !== ""}
      placeholder={say("选择要删除的时间范围", "Choose which items to delete")}
      empty={say("没有找到", "Nothing found")}
      actions={(range) => [{
        title: say("删除", "Delete"),
        run: async () => {
          // 删了找不回来，全部删除要按两次
          if (range.minutes === null && sure() !== range.en) return void sure.set(range.en);
          sure.set(null);
          const count = await clear(range.minutes, range.all);
          toast(say(`已删除 ${count} 条`, `Items deleted: ${count}`));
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
    image: seen(item) ? ((await thumbnail(item.id)) ?? undefined) : undefined,
  });
  widget.set({
    rows: await Promise.all((await recent(5)).map(row)), empty: emptyText(false),
    note: paused() ? say("已暂停记录", "Paused") : say("点击粘贴", "Click to paste"),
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
  toast(paused() ? say("已暂停记录剪贴板", "Clipboard recording paused") : say("已继续记录剪贴板", "Clipboard recording resumed"));
}

async function skip(): Promise<void> {
  await clipboard.skipNext();
  toast(say("下一次复制的内容不会记录", "The next copy won’t be recorded"));
}

async function startQueue(): Promise<void> {
  if (paused()) return toast(say("记录已暂停，请先继续记录再开始排队", "Recording is paused. Resume it before starting a queue"), true);
  await queue.start([], true);
}

async function pasteNext(): Promise<void> {
  await queue.next().catch((error: unknown) => {
    if (error instanceof AtlasError && error.code !== "failed") throw error;
    toast(say("队列中没有内容", "Nothing is queued"));
  });
}

/** 没人用电脑时，一张一张认图片里的字。 */
async function recognizeWhenIdle(): Promise<void> {
  const state = setting("ocr") === false ? "none" : await recognizeOne().catch(() => "none" as const);
  setTimeout(() => void recognizeWhenIdle(), state === "done" ? 500 : 30_000);
}

async function begin(): Promise<void> {
  await prepare();
  await settle();
  await tidy();
  paused.set((await Storage.getItem(PAUSED)) === "yes");
  // 按复制的先后一条一条记
  let last: Promise<unknown> = Promise.resolve();
  clipboard.onChanged((copied) => {
    last = last.then(() => record(copied)).catch((error: unknown) => setProblem(String(error)));
  });
  clipboard.onTooBig((size) => toast(say(`刚复制的内容有 ${bytes(size)}，过大，未记录`, `What you copied is ${bytes(size)}, which is too large to record`)));
  clipboard.onFailed((error) => setProblem(say(`未能保存：${error}`, `Couldn’t save: ${error}`)));
  effect(() => {
    const rules = { paused: paused(), remote: setting<boolean>("remote") ?? false, ignore: setting<string[] | undefined>("ignore") ?? [] };
    void clipboard.watch(rules).then((result) => {
      access.set(result.access);
      setProblem(
        result.access === "ok" ? null
        : result.access === "ask" ? say("系统每次读取剪贴板都会询问。请在“隐私与安全性 › 粘贴”中改为始终允许", "macOS asks every time. Set it to always allow in Privacy & Security › Paste")
        : say("系统未允许 Atlas 读取剪贴板，因此没有新记录", "macOS doesn’t let Atlas read the clipboard, so nothing new is recorded"),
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
  menuBar.panel(() => <Glance paused={paused()} empty={emptyText(false)} paste={(item) => paste({ id: item.id }, item)} pause={togglePause} skip={skip} queue={startQueue} />, { width: 340 });
  effect(() => {
    if (!menuBar.on()) return;
    // 不写内容就只有工具的图标
    menuBar.set(paused() ? { parts: [{ icon: "assets/bar.svg" }, { symbol: "pause.fill" }], tip: say("剪贴板历史，已暂停记录", "Clipboard history, paused") } : { tip: say("剪贴板历史", "Clipboard history") });
    menuBar.menu([
      { command: "history", symbol: "clock.arrow.circlepath" }, { command: "library", symbol: "macwindow" }, "-",
      { command: "pause", title: say("记录复制的内容", "Record what you copy"), symbol: "record.circle", on: !paused() }, { command: "skip", symbol: "eye.slash", off: paused() }, "-",
      { title: say("排队粘贴", "Paste queue"), symbol: "list.number", off: paused(), items: ["queue", "paste-next", "stop-queue"] }, {
        title: say("清理", "Clear"), symbol: "trash",
        items: [...RANGES.filter((r) => r.minutes).map((r) => ({ symbol: "clock.badge.xmark", id: `clear ${r.minutes}`, title: say(r.zh, r.en) })), "-", { command: "clear", title: say("更多…", "More…"), symbol: "ellipsis.circle" }],
      },
    ]);
  });
  // 图片和文件没有纯文本，照原样贴
  menuBar.onMiddle(async () => {
    const [item] = await recent(1);
    if (!item) return toast(emptyText(false));
    return paste({ id: item.id, ...(hasText(item) && { plain: true }) }, item);
  });
  menuBar.onItem(async (id) => {
    const count = await clear(Number(id.split(" ")[1]));
    toast(say(`已删除 ${count} 条`, `Items deleted: ${count}`));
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
        title: () => say("剪贴板库", "Clipboard library"), width: 1120, height: 720, minWidth: 900, minHeight: 520,
        view: (input) => <Library rules={input.id === "settings"} blocked={access() === "blocked"} />,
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
    const why = /data:locked/.test(String(error)) ? say("找不到加密密钥。数据仍在，未被删除", "the encryption key is missing. Your data hasn’t been deleted") : String(error);
    broken.set(say(`无法打开历史记录，新复制的内容也未记录：${why}`, `Couldn’t open the history, so new copies aren’t saved: ${why}`));
    setProblem(broken());
  }),
  (command) => prepare().then(() => pasteKept(command)),
  () => openWindow("library", { id: "settings" }),
);
