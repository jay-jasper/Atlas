import {
  AtlasError, Button, Choices, clipboard, colors, Field, files, Form, handleBack, insert, List, look, openCommand, say, searchText, setChrome, setProblem,
  setting, TextField, toast, Toggle, tool, triggers, type TriggerState, working,
} from "atlas-sdk";
import { effect, type InputRef, resource, Scroll, signal, Text, View } from "nsh";
import { type Argument, argumentsOf, fill, format, nest, placeCursor, strangers } from "./fill";
import { type Incoming, readFile } from "./imports";
import { protect, render } from "./markdown";
import {
  alive, allTags, bring, byId, byName, type Draft, erase, everything, exported, KEPT_DAYS, LONGEST, matching, overlaps, pin, prepare, recover, remove, save, type Snippet,
  sort, tagsOf, taken, used,
  follow,
} from "./store";

/** 正等着填表的缩写。 */
let held: string | null = null;

const usesClipboard = (body: string) => /\{clipboard[\s|}]/.test(body);

/** 填好变量，得到要插入的内容。`values` 是表里填的。 */
async function make(snippet: Pick<Snippet, "body" | "rich">, values: Record<string, string>) {
  const body = nest(snippet.body, byName);
  const copied = usesClipboard(body) ? ((await clipboard.current().catch(() => null)) ?? "") : "";
  const filled = fill(body, {
    now: new Date(), chinese: look().chinese, clipboard: copied, uuid: () => crypto.randomUUID().toUpperCase(), snippet: byName, values,
    protect: snippet.rich ? protect : undefined,
  });
  if (!snippet.rich) return placeCursor(filled);
  const { html, plain } = render(filled);
  return { ...placeCursor(plain), html: placeCursor(html).text };
}

const explain = (error: unknown) => {
  const text = error instanceof Error ? error.message : String(error);
  return text.startsWith("loop:") ? say(`片段互相套成了圈：${text.slice(5)}`, `These snippets include each other: ${text.slice(5)}`) : text;
};

const argsOf = (snippet: Snippet) => argumentsOf(nest(snippet.body, byName));

async function put(snippet: Snippet, values: Record<string, string>): Promise<void> {
  const content = await make(snippet, values);
  const waiting = held;
  held = null;
  if (waiting === snippet.id) {
    // 用户打的缩写还在原处，换掉它
    await triggers.expand(snippet.id, content);
  } else {
    const { copied } = await insert({ ...content, restore: true }).catch(async (error: unknown) => {
      if (!(error instanceof AtlasError) || error.code !== "denied") throw error;
      await clipboard.write(content);
      return { copied: true };
    });
    if (copied) toast(say("已复制，按 ⌘V 粘贴", "Copied. Press ⌘V to paste"));
  }
  await used(snippet.id);
}

/** 用户打完了一个缩写。 */
async function triggered(id: string): Promise<void> {
  const snippet = byId(id);
  if (!snippet) return;
  try {
    if (argsOf(snippet).length) {
      await triggers.hold(id);
      held = id;
      return openCommand("search", { id });
    }
    await triggers.expand(id, await make(snippet, {}));
    await used(id);
  } catch (error) {
    // 用户接着打字了，就当没这回事
    if (error instanceof AtlasError && /text:(late|moved)/.test(error.detail)) return;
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
        status={say("文字片段", "Snippets")}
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
          { title: say("再建一个一样的", "Duplicate"), shortcut: "mod+d", run: () => save({ ...s, name: `${s.name} 2`, keyword: "", rich: s.rich === 1 }) },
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
      <Scroll style={{ flex: 1 }}><Text style={{ fontSize: 13, lineHeight: 20, color: colors().text }}>{s.body.slice(0, 20_000)}</Text></Scroll>
      <If when={odd.length}><Text style={{ fontSize: 12, color: colors().sub }}>{strange(odd)}</Text></If>
      <If when={s.tags}><Text style={{ numberOfLines: 1, fontSize: 12, color: colors().sub }}>{s.tags}</Text></If>
    </View>
  );
}
const strange = (odd: string[]) => say(`不认识这些变量，会原样插入：${odd.join(" ")}`, `These placeholders aren’t supported and are inserted as they are: ${odd.join(" ")}`);

const today = () => format(new Date(), "yyyy-MM-dd", true);

/** 插入前要填的表，下面实时显示结果。 */
function Fill(props: { snippet: Snippet }) {
  const args = argsOf(props.snippet);
  const values = signal<Record<string, string>>(
    Object.fromEntries(args.map((a) => [a.name, a.default ?? (a.type === "date" ? today() : a.type === "options" ? a.options[0]! : "")])),
  );
  const missing = () => args.filter((a) => a.default === undefined && !values()[a.name]);
  const result = resource(() => values(), (now) => make(props.snippet, now));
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
          ) : (
            <TextField testID={`arg-${index()}`} autoFocus={index() === 0} lines={type === "lines" ? 5 : 0} label={label(arg(), args)} placeholder={type === "date" ? "2026-01-31" : undefined} value={values()[name]!} onChange={set} />
          );
        }}
      </Each>
      <Field label={say("结果", "Result")}><Text testID="result" style={{ fontSize: 13, lineHeight: 20, color: colors().text }}>{result()?.text ?? ""}</Text></Field>
    </Form>
  );
}
const label = (arg: Argument, all: Argument[]) => (arg.name.startsWith("#") ? (all.length > 1 ? say(`第 ${arg.name.slice(1)} 处`, `Field ${arg.name.slice(1)}`) : say("内容", "Text")) : arg.name);

const VARIABLES: [code: string, zh: string, en: string][] = [
  ["{date}", "日期", "Date"], ["{time}", "时间", "Time"], ["{date offset=\"+1d\"}", "明天", "Tomorrow"], ["{clipboard}", "剪贴板", "Clipboard"], ["{cursor}", "光标停在这", "Cursor"],
  ["{uuid}", "随机编号", "UUID"], ["{argument name=\"称呼\"}", "插入前填", "Ask me"], ["{snippet name=\"\"}", "另一个片段", "Snippet"],
];

/** 新建和编辑。`snippet` 没写就是新建。 */
function Edit(props: { snippet?: Snippet; text?: string; done: () => void }) {
  const old = props.snippet;
  const draft = signal<Draft>(old ? { ...old, rich: old.rich === 1 } : { name: "", body: props.text ?? "", keyword: "", tags: "", rich: false });
  const set = (part: Partial<Draft>) => draft.update((now) => ({ ...now, ...part }));
  let body: InputRef | undefined;
  const clash = () => taken(draft().keyword.trim(), old?.id);
  const keywordNote = () => {
    const keyword = draft().keyword.trim();
    const near = overlaps(keyword, old?.id).filter((s) => s !== clash());
    if (/\s/.test(keyword)) return say("缩写里不能有空格", "Keywords can’t contain spaces");
    if (clash()) return say(`“${clash()!.name}”已经用了这个缩写`, `“${clash()!.name}” already uses this keyword`);
    if (near.length) return say(`和“${near[0]!.name}”的缩写 ${near[0]!.keyword} 开头相同，短的会先展开`, `Starts like ${near[0]!.keyword} (“${near[0]!.name}”). The shorter one expands first`);
    return say("在任何应用里打它就会展开。用 ; 或 / 开头不容易误触发", "Type it in any app to expand. Start with ; or / to avoid accidents");
  };
  const store = async () => {
    const now = draft();
    if (!now.body) return toast(say("内容是空的", "The text is empty"), true);
    if (now.body.length > LONGEST) return toast(say(`内容最多 ${LONGEST} 个字`, `The text can have up to ${LONGEST} characters`), true);
    if (clash() || /\s/.test(now.keyword.trim())) return toast(keywordNote(), true);
    await save(now, old?.id);
    toast(say("已保存", "Saved"));
    props.done();
  };
  effect(() => setChrome({ title: old ? say("编辑片段", "Edit snippet") : say("新建片段", "New snippet"), search: false, unsaved: true, actions: [{ title: say("保存", "Save"), shortcut: "mod+enter", run: store }] }));
  return (
    <Form>
      <TextField testID="name" autoFocus label={say("名字", "Name")} note={say("留空就用内容的第一行", "Leave it empty to use the first line")} value={draft().name} onChange={(name) => set({ name })} />
      <TextField testID="body" lines={8} label={say("内容", "Text")} note={strangers(draft().body).length ? strange(strangers(draft().body)) : undefined} value={draft().body} onChange={(next) => set({ body: next })} handle={(input) => (body = input)} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        <Each of={VARIABLES} key={([code]) => code}>{(v) => <Button title={say(v()[1], v()[2])} onPress={() => body?.insertText(v()[0])} />}</Each>
      </View>
      <TextField testID="keyword" label={say("缩写", "Keyword")} note={keywordNote()} value={draft().keyword} onChange={(keyword) => set({ keyword })} />
      <TextField testID="tags" label={say("标签", "Tags")} note={say("几个标签用逗号分开", "Separate tags with commas")} value={draft().tags} onChange={(tags) => set({ tags })} />
      <Toggle label={say("带格式", "Formatted")} note={say("用 Markdown 写：**粗体**、*斜体*、[文字](网址)、- 列表", "Write it in Markdown: **bold**, *italic*, [text](link), - list")} value={draft().rich} onChange={(rich) => set({ rich })} />
    </Form>
  );
}

const TYPES = ["json", "csv", "alfredsnippets", "yml", "yaml", "plist", "textexpander"];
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
  if (secure !== null) return say(`${secure || "有应用"} 正占用安全输入，缩写暂时不能用`, `${secure || "An app"} is using secure input, so keywords don’t work right now`);
  return null;
}

async function begin(): Promise<void> {
  await prepare();
  follow();
  triggers.onTriggered((id) => void triggered(id));
  triggers.onState((state) => setProblem(stateProblem(state)));
  effect(() => {
    const when = setting<string>("when");
    const list = alive().filter((s) => s.keyword).map((s) => ({ id: s.id, text: s.keyword }));
    // 没有缩写就不去听按键，也不用问权限
    if (!list.length && !registered) return;
    registered = true;
    triggers.set({ triggers: list, wait: when === "keep" || when === "drop", keep: when === "keep", inside: setting<boolean>("inside") ?? false, ignore: setting<string[] | undefined>("ignore") ?? [] })
      .catch((error: unknown) => console.warn(String(error)));
  });
}
let registered = false;

tool(
  {
    search: { view: (input) => <Search fill={input.id} /> },
    new: { view: (input) => <Edit text={input.text} done={() => openCommand("search")} /> },
    import: { view: () => <Import /> },
    export: { run: exportAll },
  },
  () => void begin().catch((error: unknown) => setProblem(say(`片段打不开：${String(error)}`, `Couldn’t open your snippets: ${String(error)}`))),
);
