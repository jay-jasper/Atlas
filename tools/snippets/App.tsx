import {
  AtlasError, Button, Choices, clipboard, colors, Field, files, Form, handleBack, insert, List, look, menuBar, openCommand, say, searchText, setChrome, setProblem,
  setting, TextField, toast, Toggle, tool, triggers, type TriggerState, openWindow, working,
} from "atlas-sdk";
import { effect, resource, Scroll, signal, Storage, Text, View } from "nsh";
import { Input } from "nsh/base";
import { barOf, menuOf, picked } from "./bar";
import { codeless } from "./codeless";
import { type Argument, argumentsOf, fill, format, type Manner, nest, placeCursor, recase, strangers } from "./fill";
import { type Incoming, readFile, TYPES } from "./imports";
import { Glance } from "./Glance";
import { Library } from "./Library";
import { protect, render } from "./markdown";
import { loadPause, pause, paused, pauseNote } from "./pause";
import { Pieces, piecesOf } from "./Pieces";
import {
  alive, allTags, appsOf, bring, byId, byName, type Draft, draftOf, EMPTY, erase, everything, exported, KEPT_DAYS, LONGEST, matching, pin, prepare, recover, remove, save, type Snippet,
  sort, tagsOf, used,
  follow,
} from "./store";
import { explain, keywordNote, refusal, strange, USUAL, variables } from "./words";

/** 正等着填表的缩写，和打它时的大小写。 */
let held: { id: string; manner: Manner } | null = null;

const usesClipboard = (body: string) => /\{clipboard[\s|}]/.test(body);

/** 填好变量，得到要插入的内容。`values` 是表里填的，`manner` 是打缩写时的大小写。 */
async function make(snippet: Pick<Snippet, "body" | "rich" | "cased">, values: Record<string, string>, written: Manner = "as") {
  const manner = snippet.cased ? written : "as";
  const body = nest(snippet.body, byName);
  const copied = usesClipboard(body) ? ((await clipboard.current().catch(() => null)) ?? "") : "";
  const filled = fill(body, {
    now: new Date(), chinese: look().chinese, clipboard: copied, uuid: () => crypto.randomUUID().toUpperCase(), snippet: byName, values,
    protect: snippet.rich ? protect : undefined,
  });
  if (!snippet.rich) return placeCursor(recase(filled, manner));
  const { html, plain } = render(filled);
  return { ...placeCursor(recase(plain, manner)), html: placeCursor(recase(html, manner, true)).text };
}

const argsOf = (snippet: Snippet) => argumentsOf(nest(snippet.body, byName));

const taught = "taught";
/** 从搜索或菜单插入以后教一句缩写，下回就不用找了。一条最多说 3 次。 */
async function teach({ id, keyword, apps }: Snippet): Promise<void> {
  if (!keyword || apps || paused() || problem()) return;
  const times = JSON.parse((await Storage.getItem(taught)) ?? "{}") as Record<string, number>;
  if ((times[id] ?? 0) >= 3) return;
  await Storage.setItem(taught, JSON.stringify({ ...times, [id]: (times[id] ?? 0) + 1 }));
  toast(say(`下次直接打 ${keyword}`, `Next time, just type ${keyword}`));
}

const LOST = () => say("没有放进去，内容已复制，按 ⌘V 粘贴", "It wasn’t inserted. The text is copied, press ⌘V to paste");
/** 换掉用户打的缩写。填表时光标挪走了、或者用户换了应用，就不换，内容留在剪贴板里。 */
async function swap(id: string, content: { text: string; html?: string; cursor?: number }): Promise<boolean> {
  try {
    await triggers.expand(id, content);
    return true;
  } catch (error) {
    if (!(error instanceof AtlasError) || !/text:(late|moved|away)/.test(error.detail)) throw error;
    // `away` 是 Atlas 已经放进剪贴板了
    if (!error.detail.includes("away")) await clipboard.write(content);
    toast(LOST(), true);
    return false;
  }
}

async function put(snippet: Snippet, values: Record<string, string>): Promise<void> {
  const waiting = held?.id === snippet.id ? held : null;
  const content = await make(snippet, values, waiting?.manner);
  held = null;
  if (waiting) {
    if (!(await swap(snippet.id, content))) return;
  } else {
    const { copied } = await insert({ ...content, restore: true }).catch(async (error: unknown) => {
      if (!(error instanceof AtlasError) || error.code !== "denied") throw error;
      await clipboard.write(content);
      return { copied: true };
    });
    if (copied) return toast(LOST());
    await teach(snippet);
  }
  await used(snippet.id);
}

/** 从大窗口和菜单栏插入一条；要先填表的，打开搜索面板里那张表。 */
async function insertById(id: string): Promise<void> {
  const snippet = byId(id);
  if (!snippet) return;
  held = null;
  try {
    if (argsOf(snippet).length) return openCommand("search", { id });
    await put(snippet, {});
  } catch (error) {
    toast(explain(error), true);
  }
}

/** 用户打完了一个缩写。 */
async function triggered(id: string, manner: Manner): Promise<void> {
  const snippet = byId(id);
  if (!snippet) return;
  try {
    if (argsOf(snippet).length) {
      await triggers.hold(id);
      held = { id, manner };
      return openCommand("search", { id });
    }
    await triggers.expand(id, await make(snippet, {}, manner));
    await used(id);
  } catch (error) {
    // 用户接着打字了，就当没这回事
    if (error instanceof AtlasError && /text:(late|moved)/.test(error.detail)) return;
    if (error instanceof AtlasError && error.detail.includes("text:away")) return toast(LOST(), true);
    toast(explain(error), true);
  }
}

type Inner = { kind: "edit"; snippet: Snippet } | { kind: "fill"; snippet: Snippet };
const DELETED = "\u0000deleted";

function Search(props: { fill?: string }) {
  const wanted = props.fill ? byId(props.fill) : undefined;
  if (!wanted) held = null;
  const inner = signal<Inner | null>(wanted ? { kind: "fill", snippet: wanted } : null);
  const filter = signal("");
  const found = resource(() => ({ text: searchText(), n: alive() }), ({ text }) => matching(text));
  const items = () => {
    const [ids, chosen] = [searchText().trim() ? found() : null, filter()];
    return everything().filter((s) => (chosen === DELETED ? s.deleted !== null : s.deleted === null && (!chosen || tagsOf(s).includes(chosen))) && (!ids || ids.has(s.id)));
  };
  effect(() => {
    const back = () => {
      inner.set(null);
      held = null;
      return true;
    };
    // 是打缩写打开的，返回就直接收起
    handleBack(inner() && !wanted ? back : undefined);
  });
  const paste = (snippet: Snippet) => (argsOf(snippet).length ? inner.set({ kind: "fill", snippet }) : put(snippet, {}));
  const copy = async (snippet: Snippet) => {
    await clipboard.write(await make(snippet, {}));
    toast(say("已复制", "Copied"));
  };
  const next = () => {
    const all = options().map((o) => o.value);
    filter.set(all[(all.indexOf(filter()) + 1) % all.length]!);
  };
  const options = () => [
    { value: "", title: say("全部", "All") }, ...allTags().map((tag) => ({ value: tag, title: tag })), { value: DELETED, title: say("最近删除", "Recently deleted") },
  ];
  return (
    <If when={inner()} else={
      <List
        items={items()}
        id={(s) => s.id}
        title={(s) => s.name}
        detail={(s) => s.keyword}
        preview={(s) => <Preview snippet={s} />}
        text={(s) => s.body}
        placeholder={say("找片段，名字、缩写、内容都行", "Find by name, keyword, or content")}
        selectFirst={searchText() !== ""}
        status={paused() ? pauseNote() : say("文字片段", "Snippets")}
        empty={searchText() || filter() ? say("没有找到", "Nothing found") : say("还没有片段。按 ⌘N 新建一个，或者运行“导入文字片段”", "No snippets yet. Press ⌘N to make one, or run “Import snippets”")}
        header={
          <View style={{ paddingHorizontal: 12, paddingBottom: 6 }}>
            <Choices label={say("标签", "Tag")} value={filter()} options={options()} onChange={filter.set} />
          </View>
        }
        actions={(s) => s.deleted !== null ? [
          { title: say("找回", "Recover"), run: () => recover(s) },
          { title: say("彻底删除", "Delete for good"), shortcut: "ctrl+x", run: () => erase(s.id) },
        ] : [
          { title: say("插入", "Insert"), run: () => paste(s) },
          { title: say("复制", "Copy"), shortcut: "mod+enter", run: () => copy(s) },
          { title: say("编辑", "Edit"), shortcut: "mod+e", run: () => inner.set({ kind: "edit", snippet: s }) },
          { title: say("再建一个一样的", "Duplicate"), shortcut: "mod+d", run: () => save({ ...draftOf(s), name: `${s.name} 2`, keyword: "" }) },
          { title: s.pinned ? say("取消置顶", "Unpin") : say("置顶", "Pin"), shortcut: "mod+shift+p", run: () => pin(s.id, !s.pinned) },
          { title: say("删除", "Delete"), shortcut: "ctrl+x", run: async () => {
            await remove(s.id);
            toast(say(`已删除，${KEPT_DAYS} 天内可以在“最近删除”里找回`, `Deleted. You can recover it for ${KEPT_DAYS} days`));
          } },
        ]}
        always={[{ title: say("新建", "New"), shortcut: "mod+n", run: () => openCommand("new") }, { title: say("换一个标签", "Next tag"), shortcut: "mod+p", run: next }]}
      />
    }>
      {(open) => {
        const now = open();
        return now.kind === "edit" ? <Edit snippet={now.snippet} done={() => inner.set(null)} /> : <Fill snippet={now.snippet} />;
      }}
    </If>
  );
}

function Preview(props: { snippet: Snippet }) {
  const s = props.snippet;
  const odd = strangers(s.body);
  return (
    <View style={{ flex: 1, gap: 12 }}>
      <Scroll style={{ flex: 1 }}><Text style={{ fontSize: 13, lineHeight: 20, color: colors().text }}><Pieces of={piecesOf({ body: s.body.slice(0, 20_000), rich: s.rich })} /></Text></Scroll>
      <If when={odd.length}><Text style={{ fontSize: 12, color: colors().sub }}>{strange(odd)}</Text></If>
      <If when={s.tags}><Text style={{ numberOfLines: 1, fontSize: 12, color: colors().sub }}>{s.tags}</Text></If>
    </View>
  );
}

const today = () => format(new Date(), "yyyy-MM-dd", true);

/** 插入前要填的表，下面实时显示结果。 */
function Fill(props: { snippet: Snippet }) {
  const args = argsOf(props.snippet);
  const values = signal<Record<string, string>>(
    Object.fromEntries(args.map((a) => [a.name, a.default ?? (a.type === "date" ? today() : a.type === "options" ? a.options[0]! : "")])),
  );
  /** 能选几样的，现在选了哪几样。填进去时按选项的先后连起来。 */
  const picks = signal<Record<string, string[]>>(Object.fromEntries(args.filter((a) => a.type === "many").map((a) => [a.name, a.options.filter((o) => (a.default ?? "").split(",").some((d) => d.trim() === o))])));
  const toggle = ({ name, options }: Argument, option: string, on: boolean) => {
    const now = options.filter((o) => (o === option ? on : picks()[name]!.includes(o)));
    picks.update((all) => ({ ...all, [name]: now }));
    values.update((all) => ({ ...all, [name]: now.join(look().chinese ? "、" : ", ") }));
  };
  const missing = () => args.filter((a) => a.default === undefined && !values()[a.name]);
  const result = resource(() => values(), (now) => make(props.snippet, now, held?.manner));
  const go = () => {
    const [first] = missing();
    if (first) return toast(say(`还没填：${label(first, args)}`, `Fill in: ${label(first, args)}`), true);
    return put(props.snippet, values());
  };
  const many = args.some((a) => a.type === "lines");
  effect(() => setChrome({ title: props.snippet.name, search: false, unsaved: true, actions: [{ title: say("插入", "Insert"), shortcut: many ? "mod+enter" : "enter", run: go }] }));
  return (
    <Form>
      <Each of={args} key={(a) => a.name}>
        {(arg, index) => {
          const { name, type, options } = arg();
          const set = (value: string) => values.update((all) => ({ ...all, [name]: value }));
          return type === "options" ? (
            <Field label={label(arg(), args)}><Choices label={label(arg(), args)} value={values()[name]!} options={options.map((o) => ({ value: o, title: o }))} onChange={set} /></Field>
          ) : type === "many" ? (
            <Field label={label(arg(), args)}><Each of={options}>{(option) => <Toggle label={option()} value={picks()[name]!.includes(option())} onChange={(on) => toggle(arg(), option(), on)} />}</Each></Field>
          ) : (
            <TextField testID={`arg-${index()}`} autoFocus={index() === 0} lines={type === "lines" ? 5 : 0} label={label(arg(), args)} placeholder={type === "date" ? "2026-01-31" : undefined} value={values()[name]!} onChange={set} />
          );
        }}
      </Each>
      <Field label={say("结果", "Result")}><Text testID="result" style={{ fontSize: 13, lineHeight: 20, color: colors().text }}>{result()?.text ?? ""}</Text></Field>
    </Form>
  );
}
const label = (arg: Argument, all: Argument[]) =>
  (arg.name.startsWith("#") ? (all.length > 1 ? say(`第 ${arg.name.slice(1)} 处`, `Field ${arg.name.slice(1)}`) : say("内容", "Text")) : arg.name) + (arg.default === "" ? say("（可以不填）", " (optional)") : "");

/** 新建和编辑。`snippet` 没写就是新建。 */
function Edit(props: { snippet?: Snippet; text?: string; done: () => void }) {
  const old = props.snippet;
  const draft = signal<Draft>(old ? draftOf(old) : { ...EMPTY, body: props.text ?? "" });
  /** 从别处带着字来的：只差一个缩写，别的先收起来。 */
  const quick = Boolean(props.text);
  const all = signal(!quick);
  const typing = signal(false);
  const every = signal(false);
  const twin = () => (quick ? alive().find((s) => s.body.trim() === draft().body.trim()) : undefined);
  const set = (part: Partial<Draft>) => draft.update((now) => ({ ...now, ...part }));
  const text = codeless(() => draft().body, (body) => set({ body }));
  const store = async () => {
    const now = draft();
    if (!now.body) return toast(say("内容是空的", "The text is empty"), true);
    if (now.body.length > LONGEST) return toast(say(`内容最多 ${LONGEST} 个字`, `The text can have up to ${LONGEST} characters`), true);
    const refused = refusal(now.keyword, old?.id, now.apps);
    if (refused) return toast(refused, true);
    await save(now, old?.id);
    toast(say("已保存", "Saved"));
    props.done();
  };
  effect(() => setChrome({ title: old ? say("编辑片段", "Edit snippet") : say("新建片段", "New snippet"), search: false, unsaved: true, actions: [{ title: say("保存", "Save"), shortcut: typing() ? "enter" : "mod+enter", run: store }] }));
  return (
    <Form>
      <If when={twin()}>
        {(one) => (
          <View role="status" style={{ gap: 8, flexDirection: "row", alignItems: "center" }}>
            <Text style={{ flex: 1, fontSize: 13, lineHeight: 19, color: colors().text }}>{one().keyword ? say(`已经有一条一样的，打 ${one().keyword} 就行`, `You already have this one. Type ${one().keyword}`) : say(`已经有一条一样的：“${one().name}”`, `You already have this one: “${one().name}”`)}</Text>
            <Button title={say("去看看", "Show it")} onPress={() => openWindow("library", { id: one().id })} />
          </View>
        )}
      </If>
      <If when={all() && !quick}><Name draft={draft()} set={set} first /></If>
      <TextField testID="body" lines={quick ? 5 : 8} label={say("内容", "Text")} note={strangers(draft().body).length ? strange(strangers(draft().body)) : undefined} value={text.shown()} onChange={text.change} handle={text.handle} />
      <If when={all()}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          <Each of={variables().slice(0, every() ? undefined : USUAL)} key={(one) => one.code}>{(one) => <Button title={one().title} onPress={() => text.add(one().code)} />}</Each>
          <If when={!every()}><Button title={say("更多", "More")} onPress={() => every.set(true)} /></If>
        </View>
      </If>
      <Field label={say("缩写", "Keyword")} note={keywordNote(draft().keyword, old?.id, draft().apps) ?? (quick ? say("打完按 ↩ 就存好，空着也行", "Press ↩ to save. You can leave it empty") : undefined)}>
        <Input
          testID="keyword" autoFocus={quick} submitBehavior="submit" autoCorrect={false} autoCapitalize="none" accessibilityLabel={say("缩写", "Keyword")} placeholder={say("例如 ;dz", "Such as ;addr")}
          value={draft().keyword} onChange={({ value }) => set({ keyword: value })} onFocus={() => typing.set(true)} onBlur={() => typing.set(false)}
          style={{ height: 30, paddingHorizontal: 8, borderRadius: 6, borderWidth: 1, borderColor: colors().selected, fontSize: 14, fontFamily: "ui-monospace", color: colors().text, backgroundColor: colors().land, placeholderColor: colors().sub }}
        />
      </Field>
      <If when={all()} else={<View style={{ flexDirection: "row" }}><Button title={say("名字、标签和更多", "Name, tags and more")} onPress={() => all.set(true)} /></View>}>
        <If when={quick}><Name draft={draft()} set={set} /></If>
        <TextField testID="tags" label={say("标签", "Tags")} note={say("几个标签用逗号分开", "Separate tags with commas")} value={draft().tags} onChange={(tags) => set({ tags })} />
        <Toggle label={say("带格式", "Formatted")} note={say("用 Markdown 写：**粗体**、*斜体*、[文字](网址)、- 列表", "Write it in Markdown: **bold**, *italic*, [text](link), - list")} value={draft().rich} onChange={(rich) => set({ rich })} />
        <If when={/[a-z]/i.test(draft().keyword)}><Toggle label={say("跟着打的大小写变", "Match the case I type")} note={say("缩写第一个字母打成大写，结果开头也大写；全打大写，结果全大写", "Capitalize the keyword to capitalize the text. All caps gives all caps")} value={draft().cased} onChange={(cased) => set({ cased })} /></If>
      </If>
    </Form>
  );
}
const Name = (props: { draft: Draft; set: (part: Partial<Draft>) => void; first?: boolean }) => (
  <TextField testID="name" autoFocus={props.first} label={say("名字", "Name")} note={say("留空就用内容的第一行", "Leave it empty to use the first line")} value={props.draft.name} onChange={(name) => props.set({ name })} />
);

/** 选好的文件。对话框会让面板收起，再打开时接着用。 */
const chosen = signal<{ name: string; all: Incoming[] } | null>(null);

function Import() {
  const list = () => sort(chosen()?.all ?? []);
  const wanted = () => list().filter((x) => x.verdict !== "exists");
  const pick = async () => {
    const file = await files.open(TYPES);
    if (!file) return;
    try {
      chosen.set({ name: file.name, all: readFile(file) });
    } catch {
      chosen.set(null);
      return toast(say(`看不懂 ${file.name}`, `Couldn’t read ${file.name}`), true);
    }
    openCommand("import");
  };
  const go = async () => {
    const count = await working(say("正在导入片段", "Importing snippets"), bring(chosen()?.all ?? []));
    chosen.set(null);
    toast(say(`已导入 ${count} 条`, `Imported ${count} snippets`));
    openCommand("search");
  };
  effect(() => setChrome({
    title: say("导入文字片段", "Import snippets"), search: false,
    actions: [
      ...(wanted().length ? [{ title: say(`导入 ${wanted().length} 条`, `Import ${wanted().length}`), run: go }] : []),
      { title: say("选文件", "Choose a file"), shortcut: "mod+o", run: pick },
    ],
  }));
  const NOTES = { new: () => "", exists: () => say("已经有了，跳过", "Already here, skipped"), keyword: () => say("缩写已被占用，不带缩写", "Keyword in use, imported without it") };
  return (
    <Form>
      <Text style={{ fontSize: 13, lineHeight: 20, color: colors().sub }}>
        {say("能读 Raycast 和 TextExpander 的 JSON、CSV，Alfred 的 .alfredsnippets，Espanso 的 .yml，以及从系统设置的“文本替换”里拖出来的 .plist。", "Reads JSON and CSV from Raycast and TextExpander, .alfredsnippets from Alfred, .yml from Espanso, and the .plist you get by dragging from Text Replacements in System Settings.")}
      </Text>
      <Button title={chosen() ? say("换一个文件", "Choose another file") : say("选文件", "Choose a file")} onPress={() => void pick()} />
      <If when={chosen() && !list().length}><Text style={{ fontSize: 13, color: colors().text }}>{say("这个文件里没有片段", "No snippets in this file")}</Text></If>
      <Each of={list()} key={(_, i) => i}>
        {(x) => (
          <View style={{ gap: 2 }}>
            <Text style={{ numberOfLines: 1, fontSize: 13, color: x().verdict === "exists" ? colors().sub : colors().text }}>{`${x().one.name}  ${x().one.keyword}`}</Text>
            <If when={NOTES[x().verdict]()}>{(note) => <Text style={{ fontSize: 12, color: colors().sub }}>{note()}</Text>}</If>
            <If when={strangers(x().one.body).length}><Text style={{ fontSize: 12, color: colors().sub }}>{strange(strangers(x().one.body))}</Text></If>
          </View>
        )}
      </Each>
    </Form>
  );
}

async function exportAll(): Promise<void> {
  const saved = await files.save(say("文字片段.json", "Snippets.json"), exported());
  if (saved) toast(say(`已导出 ${alive().length} 条到 ${saved.name}`, `Exported ${alive().length} snippets to ${saved.name}`));
}

function stateProblem({ listening, secure }: TriggerState): string | null {
  if (!listening) return say("系统没有让 Atlas 控制其他应用，缩写不能自动展开。仍可以搜索后复制", "macOS hasn’t let Atlas control other apps, so keywords don’t expand. You can still search and copy");
  // 系统只说得出打开它时在用哪个应用，不一定是那个应用打开的，所以不说是谁占着
  if (secure !== null) return say(
    `“安全输入”开着，缩写暂时展不开。${secure ? `它打开时在用的应用是“${secure}”。` : ""}先离开密码框；还不行，就${secure ? `退出再打开“${secure}”` : "锁一次屏再解锁"}`,
    `Secure input is on, so keywords can’t expand for now. ${secure ? `${secure} was in use when it turned on. ` : ""}Leave any password field. If that doesn’t help, ${secure ? `quit and reopen ${secure}` : "lock and unlock your screen"}`,
  );
  return null;
}

/** 展开还能不能用，菜单栏的小窗里也写。 */
const state = signal<TriggerState | null>(null);
const problem = () => (state() ? stateProblem(state()!) : null);

async function togglePause(): Promise<void> {
  await pause(paused() ? 0 : undefined);
  toast(paused() ? say("已暂停，打缩写不展开", "Paused. Keywords don’t expand") : say("打缩写又会展开了", "Keywords expand again"));
}

async function begin(): Promise<void> {
  await Promise.all([prepare(), loadPause()]);
  follow();
  triggers.onTriggered((id, manner) => void triggered(id, manner));
  triggers.onState(state.set);
  effect(() => setProblem(problem()));
  menuBar.panel(() => <Glance problem={problem()} insert={insertById} />, { width: 330 });
  menuBar.onItem((id) => picked(id, insertById));
  effect(() => {
    if (!menuBar.on()) return;
    menuBar.set(barOf(problem()));
    menuBar.menu(menuOf(alive()));
  });
  effect(() => {
    const when = setting<string>("when");
    const list = alive().filter((s) => s.keyword).map((s) => ({ id: s.id, text: s.keyword, ...(s.apps && { apps: appsOf(s) }) }));
    // 没有缩写就不去听按键，也不用问权限
    if (!list.length && !registered) return;
    registered = true;
    triggers.set({ triggers: list, paused: paused(), undo: setting<boolean | undefined>("undo") ?? true, wait: when === "keep" || when === "drop", keep: when === "keep", inside: setting<boolean>("inside") ?? false, ignore: setting<string[] | undefined>("ignore") ?? [] })
      .catch((error: unknown) => console.warn(String(error)));
  });
}
let registered = false;

tool(
  {
    search: { view: (input) => <Search fill={input.id} /> },
    library: {
      window: {
        title: () => say("片段库", "Snippet library"), width: 1120, height: 720, minWidth: 900, minHeight: 520,
        view: (input) => <Library at={input.id} exportAll={exportAll} insert={insertById} copy={async (draft) => { await clipboard.write(await make({ body: draft.body, rich: Number(draft.rich), cased: 0 }, {})); toast(say("已复制", "Copied")); }} />,
      },
    },
    pause: { run: togglePause },
    new: { view: (input) => <Edit text={input.text} done={() => openCommand("search")} /> },
    import: { view: () => <Import /> },
    export: { run: exportAll },
  },
  () => void begin().catch((error: unknown) => setProblem(say(`片段打不开：${String(error)}`, `Couldn’t open your snippets: ${String(error)}`))),
  undefined,
  () => openWindow("library", { id: "settings" }),
);
