import { ask as question, Button, Choices, closePanel, colors, commands, copyText, db, Field, Form, handleKeys, insert, List, openCommand, program, say, searchText, selection, setChrome, setSearchText, TextField, toast, tool } from "atlas-sdk";
import { cleanup, effect, resource, Scroll, type ScrollRef, signal, Text, untracked, View } from "nsh";
import { TextView } from "nsh/base";
import { compare } from "../diff/diff";
import { nameOf } from "../shared/files";
import { ask, current, isCommand, type Kind, kindName, modelsOf, options, service, type Service, type Turn } from "./model";
import { all, builtIn, instructions, mine, type Skill, words } from "./skills";

interface Row extends Turn {
  id: string;
  failed?: string;
}
interface Chat {
  id: string;
  title: string;
  kind: Kind;
  /** 命令那边的会话编号，用来接着聊。 */
  session: string;
  at: number;
}
const ready = db.run([
  { sql: "CREATE TABLE IF NOT EXISTS chats (id TEXT PRIMARY KEY, title TEXT, kind TEXT, session TEXT, at INTEGER)" },
  { sql: "CREATE TABLE IF NOT EXISTS turns (id TEXT PRIMARY KEY, chat TEXT, role TEXT, text TEXT, images TEXT, failed TEXT, at INTEGER)" },
]);
let last = Date.now();
const newId = () => String((last = Math.max(last + 1, Date.now())));
const keepTurn = (chat: string, t: Row) => db.run([{ sql: "INSERT OR REPLACE INTO turns (id, chat, role, text, images, failed, at) VALUES (?, ?, ?, ?, ?, ?, ?)", params: [t.id, chat, t.role, t.text, JSON.stringify(t.images), t.failed ?? null, Number(t.id)] }]);
const keepChat = (c: Chat) => db.run([{ sql: "INSERT OR REPLACE INTO chats (id, title, kind, session, at) VALUES (?, ?, ?, ?, ?)", params: [c.id, c.title, c.kind, c.session, c.at] }]);

function Reply(props: { text: string; live: boolean }) {
  return (
    <TextView
      markdown={props.text}
      options={{ streaming: props.live, html: false }}
      selectable
      styles={{
        root: { fontSize: 14, lineHeight: 21, color: colors().text }, heading: { fontWeight: 600, color: colors().text }, link: { color: colors().text, textDecorationLine: "underline" },
        codeBlock: { backgroundColor: colors().land, borderRadius: 8, padding: 10, fontSize: 12 }, code: { fontFamily: "Menlo", fontSize: 12.5 },
      }}
      onLinkPress={({ url }) => void program.run("chat", ["open", url])}
    />
  );
}
function Talk(props: { id?: string; text?: string; files?: string[] }) {
  const chat = signal<Chat | null>(null);
  const turns = signal<Row[]>([]);
  const kind = signal<Kind | null>(null);
  const busy = signal(false);
  const quote = signal(props.text?.trim() ?? "");
  const images = signal<string[]>(props.files ?? []);
  let stop: (() => void) | undefined;
  let scroll: ScrollRef | undefined;
  const end = () => setTimeout(() => scroll?.scrollToEnd({ animated: false }), 30);
  const load = async () => {
    await ready;
    if (props.id) {
      const [found] = await db.query<Chat>("SELECT * FROM chats WHERE id = ?", [props.id]) as unknown as Chat[];
      const rows = await db.query<Record<string, string>>("SELECT * FROM turns WHERE chat = ? ORDER BY at", [props.id]);
      if (found) chat.set(found);
      turns.set(rows.map((r) => ({ id: r.id!, role: r.role as Row["role"], text: r.text!, images: JSON.parse(r.images || "[]") as string[], failed: r.failed ?? undefined })));
      end();
    }
    kind.set(chat()?.kind ?? (await current()));
  };
  void load();
  // 面板收起也接着答完；换到别的界面才停
  cleanup(() => stop?.());

  const send = async (typed: string) => {
    const k = kind();
    if (busy() || (!typed && !quote() && !images().length)) return;
    if (!k) return openCommand("setup");
    const text = [quote() && (typed ? `${quote()}\n\n---\n\n${typed}` : quote()), !quote() && typed].filter(Boolean).join("");
    const now = chat() ?? { id: newId(), title: (typed || quote() || say("一张图", "An image")).replace(/\s+/g, " ").slice(0, 60), kind: k, session: "", at: 0 };
    const user: Row = { id: newId(), role: "user", text, images: images() };
    const before = turns().filter((t) => t.failed === undefined);
    turns.set([...before, user]);
    quote.set("");
    images.set([]);
    setSearchText("");
    now.at = Date.now();
    chat.set({ ...now });
    await keepChat(now);
    await keepTurn(now.id, user);
    await answer(now, [...before, user]);
  };
  const answer = async (now: Chat, history: Row[]) => {
    const reply: Row = { id: newId(), role: "assistant", text: "", images: [] };
    busy.set(true);
    turns.set([...history, reply]);
    end();
    const show = (next: Partial<Row>) => {
      Object.assign(reply, next);
      turns.set([...history, { ...reply }]);
    };
    const job = ask(now.kind, { system: options().system, session: now.session, turns: history }, (add) => { show({ text: reply.text + add }); end(); });
    stop = job.stop;
    try {
      const done = await job.done;
      if (done.session) { now.session = done.session; chat.set({ ...now }); await keepChat(now); }
      if (done.stopped) now.session = "";
      if (done.cut) show({ failed: say("太长，说到一半停了", "Cut off because it got too long") });
    } catch (error) {
      show({ failed: (error as Error).message });
    }
    stop = undefined;
    busy.set(false);
    if (reply.text || reply.failed) await keepTurn(now.id, reply);
    else turns.set(history);
  };
  const again = async () => {
    const history = turns().slice(0, turns().findLastIndex((t) => t.role === "user") + 1);
    for (const t of turns().slice(history.length)) await db.run([{ sql: "DELETE FROM turns WHERE id = ?", params: [t.id] }]);
    // 那边记着刚才那次回答，重问要从头带上
    chat.set({ ...chat()!, session: "" });
    await answer(chat()!, history);
  };
  const take = async () => {
    const got = await selection.read();
    if (got.text?.trim()) quote.set(got.text.trim());
    if (got.files?.length) images.set([...images(), ...got.files.filter((f) => /\.(png|jpe?g|gif|webp|heic|tiff?)$/i.test(f))]);
    if (!got.text && !got.files?.length) toast(say("没有选中内容", "Nothing is selected"));
    await openCommand("chat", { id: chat()?.id, text: quote(), files: images() });
  };
  const shoot = async () => {
    closePanel();
    const file = await program.json<string>("chat", ["shot"], { seconds: 300 });
    await openCommand("chat", { id: chat()?.id, text: quote(), files: file ? [...images(), file] : images() });
  };
  handleKeys((key) => { if (key === "enter") void send(searchText().trim()); });
  cleanup(() => handleKeys(undefined));
  effect(() => {
    const reply = [...turns()].reverse().find((t) => t.role === "assistant" && t.text);
    const k = kind();
    setChrome({
      placeholder: turns().length ? say("接着问", "Ask a follow-up") : say("问点什么", "Ask anything"),
      status: busy() ? say("正在回答", "Answering") : k ? `${kindName(k)}${service(k).model ? `  ${service(k).model}` : ""}` : "",
      actions: [
        busy() ? { title: say("停下", "Stop"), shortcut: "mod+.", run: () => stop?.() } : { title: say("发送", "Send"), run: () => send(searchText().trim()) },
        ...(reply && !busy() ? [{ title: say("复制回答", "Copy the answer"), shortcut: "mod+shift+c", run: () => copyText(reply.text) }, { title: say("放到光标处", "Insert at the cursor"), shortcut: "mod+shift+enter", run: () => put(reply.text) }, { title: say("重新回答", "Answer again"), shortcut: "mod+r", run: again }] : []),
        { title: say("带上选中的内容", "Add the selection"), run: take },
        { title: say("带上截图", "Add a screenshot"), shortcut: "mod+shift+s", run: shoot },
        { title: say("新对话", "New chat"), shortcut: "mod+n", run: () => openCommand("chat") },
        { title: say("以前的对话", "Past chats"), run: () => openCommand("history") },
        { title: say("AI 设置", "AI settings"), run: () => openCommand("setup") },
      ],
    });
  });
  return (
    <View style={{ flex: 1 }}>
      <Scroll ref={(node: ScrollRef) => (scroll = node)} style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 20, paddingVertical: 16, gap: 18 }}>
          <Each of={turns()} key={(t) => t.id}>
            {(turn) => (
              <View style={{ gap: 6 }}>
                <If when={turn().role === "user"} else={<Reply text={turn().text} live={busy() && turn().id === turns().at(-1)?.id} />}>
                  <View style={{ alignSelf: "flex-end", maxWidth: 560, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 14, backgroundColor: colors().selected, gap: 4 }}>
                    <If when={turn().images.length}><Text style={{ fontSize: 12, color: colors().sub }}>{turn().images.map(nameOf).join("  ")}</Text></If>
                    <Text style={{ fontSize: 14, lineHeight: 20, color: colors().text }}>{turn().text}</Text>
                  </View>
                </If>
                <If when={busy() && turn().role === "assistant" && !turn().text}><Text style={{ fontSize: 13, color: colors().sub }}>{say("在想", "Thinking")}</Text></If>
                <If when={turn().failed}>{(why) => <Text accessibilityLiveRegion="polite" style={{ fontSize: 13, lineHeight: 19, color: colors().text }}>{say(`没答完：${why()}`, `Didn’t finish: ${why()}`)}</Text>}</If>
              </View>
            )}
          </Each>
          <If when={kind() === null && !turns().length}><Text style={{ fontSize: 13, lineHeight: 19, color: colors().sub }}>{say("还没选用哪个 AI。按 ⌘K，打开 AI 设置", "No AI is set up yet. Press ⌘K and open AI settings")}</Text></If>
        </View>
      </Scroll>
      <If when={quote() || images().length}>
        <View style={{ paddingHorizontal: 20, paddingVertical: 10, flexDirection: "row", alignItems: "center", gap: 10, borderTopWidth: 1, borderColor: colors().selected }}>
          <Text style={{ flex: 1, fontSize: 12, color: colors().sub, numberOfLines: 2 }}>{[say("会一起发出去：", "Will be sent along: "), quote().slice(0, 200), images().map(nameOf).join("  ")].filter(Boolean).join(" ")}</Text>
          <Button title={say("不带了", "Remove")} onPress={() => { quote.set(""); images.set([]); }} />
        </View>
      </If>
    </View>
  );
}
async function put(text: string): Promise<void> {
  if ((await insert({ text, restore: true })).copied) toast(say("已复制，按 ⌘V 粘贴", "Copied. Press ⌘V to paste"));
}
function History() {
  const round = signal(0);
  const found = resource(async () => {
    round();
    const typed = searchText().trim();
    await ready;
    const like = `%${typed.replace(/[\\%_]/g, "\\$&")}%`;
    return await db.query<Record<string, string>>("SELECT * FROM chats WHERE title LIKE ? ESCAPE '\\' OR id IN (SELECT chat FROM turns WHERE text LIKE ? ESCAPE '\\') ORDER BY at DESC LIMIT 300", [like, like]) as unknown as Chat[];
  });
  const drop = async (c: Chat) => {
    if ((await question(say(`删除“${c.title}”？`, `Delete “${c.title}”?`), [say("删除", "Delete"), say("取消", "Cancel")])) !== 0) return;
    const rows = await db.query<{ images: string }>("SELECT images FROM turns WHERE chat = ?", [c.id]);
    await program.json("chat", ["drop", ...rows.flatMap((r) => JSON.parse(r.images || "[]") as string[])]);
    await db.run([{ sql: "DELETE FROM turns WHERE chat = ?", params: [c.id] }, { sql: "DELETE FROM chats WHERE id = ?", params: [c.id] }]);
    round.update((n) => n + 1);
  };
  return (
    <List
      items={found() ?? []}
      loading={found.loading() && !found()}
      id={(c) => c.id}
      title={(c) => c.title}
      detail={(c) => `${kindName(c.kind)}  ${new Date(Number(c.at)).toLocaleDateString()}`}
      selectFirst={searchText() !== ""}
      placeholder={say("搜标题和说过的话", "Search titles and messages")}
      empty={searchText() ? say("没有找到", "Nothing found") : say("还没有对话", "No chats yet")}
      actions={(c) => [{ title: say("接着聊", "Continue"), run: () => openCommand("chat", { id: c.id }) }, { title: say("删除", "Delete"), shortcut: "mod+backspace", run: () => drop(c) }]}
      always={[{ title: say("新对话", "New chat"), shortcut: "mod+n", run: () => openCommand("chat") }]}
    />
  );
}
function Setup() {
  const kind = signal<Kind>((options().kind || "claude") as Kind);
  const have = resource(() => program.json<Kind[]>("chat", ["have"], { seconds: 15 }));
  const problem = signal("");
  const change = (next: Partial<Service>) => options.set({ ...options(), kind: kind(), services: { ...options().services, [kind()]: { ...service(kind()), ...next } } });
  const pick = (k: Kind) => { kind.set(k); problem.set(""); void options.set({ ...options(), kind: k }); };
  const test = async () => {
    problem.set(say("正在试", "Trying"));
    let text = "";
    try {
      await ask(kind(), { turns: [{ role: "user", text: "Reply with the single word: ok", images: [] }] }, (add) => (text += add)).done;
      problem.set(text ? say("能用", "It works") : say("没有回答", "No answer"));
    } catch (error) { problem.set((error as Error).message); }
  };
  void current().then((k) => { if (k) kind.set(k); });
  setChrome({ search: false, title: say("AI 设置", "AI settings"), actions: [{ title: say("试一下", "Try it"), run: test }] });
  const s = () => service(kind());
  return (
    <Form>
      <Field label={say("用哪个", "Use")} note={isCommand(kind()) ? (have() && !have()!.includes(kind()) ? say(`这台电脑上没找到 ${kind()} 命令，先装好、在终端里登录`, `The ${kind()} command isn’t on this Mac. Install it and sign in from Terminal`) : say("用你在终端里登录好的账号，不用填密钥。不给它读写文件的工具", "Uses the account you signed in with in Terminal, so no key is needed. It gets no tools to touch your files")) : kind() === "ollama" ? say("在自己电脑上跑，不联网", "Runs on your own Mac, offline") : say("内容会发给你填的地址", "What you send goes to the address below")}>
        <Choices label={say("用哪个", "Use")} value={kind()} options={(["claude", "codex", "anthropic", "openai", "ollama"] as Kind[]).map((value) => ({ value, title: kindName(value) }))} onChange={pick} />
      </Field>
      <Each of={[kind()]} key={(k) => k}>
        {(k) => (
          <View style={{ gap: 16 }}>
            <If when={!isCommand(k())}><TextField testID="base" label={say("地址", "Address")} value={s().base} onChange={(base) => void change({ base })} /></If>
            <If when={!isCommand(k()) && k() !== "ollama"}><TextField testID="key" secret label={say("密钥", "API key")} note={say("存在这个工具加密的数据库里", "Stored in this tool’s encrypted database")} value={s().key} onChange={(key) => void change({ key })} /></If>
            <TextField testID="model" label={isCommand(k()) ? say("模型，空着就用它自己的设置", "Model. Leave empty to use its own setting") : say("模型", "Model")} value={s().model} onChange={(model) => void change({ model })} />
            <If when={!isCommand(k())}><Button title={say("从列表里选模型", "Pick from a list")} onPress={() => void openCommand("models", { id: k() })} /></If>
          </View>
        )}
      </Each>
      <TextField testID="system" label={say("每次都带上的要求，可以空着", "Instructions for every chat, optional")} value={options().system} onChange={(system) => void options.set({ ...options(), system })} lines={3} />
      <If when={problem()}><Text accessibilityLiveRegion="polite" style={{ fontSize: 13, lineHeight: 19, color: colors().text }}>{problem()}</Text></If>
    </Form>
  );
}
function Models(props: { kind: Kind }) {
  const found = resource(() => modelsOf(props.kind));
  return (
    <List
      items={(found() ?? []).filter((m) => m.toLowerCase().includes(searchText().trim().toLowerCase()))}
      loading={found.loading()}
      id={(m) => m}
      title={(m) => m}
      detail={(m) => (m === service(props.kind).model ? say("正在用", "In use") : "")}
      selectFirst={searchText() !== ""}
      placeholder={say("找模型", "Find a model")}
      empty={found.error() ? (found.error() as Error).message : say("没有模型", "No models")}
      actions={(m) => [{ title: say("用它", "Use it"), run: async () => { await options.set({ ...options(), kind: props.kind, services: { ...options().services, [props.kind]: { ...service(props.kind), model: m } } }); await openCommand("setup"); } }]}
    />
  );
}

function Skills(props: { text?: string }) {
  return (
    <List
      items={all().filter((s) => `${s.title} ${s.prompt}`.toLowerCase().includes(searchText().trim().toLowerCase()))}
      id={(s) => s.id}
      title={(s) => s.title}
      detail={(s) => (builtIn().some((b) => b.id === s.id) ? "" : say("自己加的", "Yours"))}
      preview={(s) => <View style={{ padding: 16 }}><Text style={{ fontSize: 13, lineHeight: 19, color: colors().text }}>{s.prompt}</Text></View>}
      selectFirst={searchText() !== ""}
      placeholder={say("找技能", "Find a skill")}
      empty={say("没有找到", "Nothing found")}
      actions={(s) => [
        { title: say("用在选中的文字上", "Use on the selection"), run: () => start(s.id, props.text) },
        ...(mine().some((m) => m.id === s.id) ? [
          { title: say("改", "Edit"), shortcut: "mod+e", run: () => openCommand("skill", { id: s.id }) },
          { title: say("删除", "Delete"), shortcut: "mod+backspace", run: async () => { if ((await question(say(`删除“${s.title}”？`, `Delete “${s.title}”?`), [say("删除", "Delete"), say("取消", "Cancel")])) === 0) { await commands.delete(s.id); await mine.set(mine().filter((m) => m.id !== s.id)); } } },
        ] : []),
      ]}
      always={[{ title: say("加一个技能", "Add a skill"), shortcut: "mod+n", run: () => openCommand("skill") }]}
    />
  );
}
function EditSkill(props: { id?: string }) {
  const old = mine().find((m) => m.id === props.id);
  const title = signal(old?.title ?? "");
  const prompt = signal(old?.prompt ?? "");
  effect(() => setChrome({ search: false, title: old?.title ?? say("新技能", "New skill"), actions: title().trim() && prompt().trim() ? [{ title: say("存好", "Save"), shortcut: "mod+s", run: async () => {
    const next: Skill = { id: old?.id ?? `my-${Date.now().toString(36)}`, title: title().trim(), prompt: prompt().trim() };
    await mine.set(old ? mine().map((m) => (m.id === old.id ? next : m)) : [...mine(), next]);
    if (!(await commands.save({ id: next.id, title: next.title, icon: "assets/skills.svg", keywords: ["ai"] }))) toast(say("技能存好了，但搜索里放不下更多命令", "Saved, but no more commands fit in search"));
    await openCommand("skills");
  } }] : [] }));
  return (
    <Form>
      <TextField testID="title" label={say("名字", "Name")} value={title()} onChange={(v) => title.set(v)} autoFocus />
      <TextField testID="prompt" label={say("要怎么改选中的文字", "What to do with the selected text")} value={prompt()} onChange={(v) => prompt.set(v)} lines={6} placeholder={say("例如：改成给客户看的更新说明，分点写", "For example: turn this into customer release notes with bullets")} />
    </Form>
  );
}
async function start(id: string, given?: string): Promise<void> {
  await mine.ready;
  const text = given || (await selection.read()).text;
  if (!text?.trim()) return toast(say("先选中一段文字", "Select some text first"), true);
  await openCommand("change", { id, text });
}
function Change(props: { id: string; text: string }) {
  const skill = all().find((s) => s.id === props.id);
  const out = signal("");
  const state = signal<"going" | "done" | "failed">("going");
  const problem = signal("");
  let stop: (() => void) | undefined;
  const run = async () => {
    const kind = await current();
    if (!kind) return openCommand("setup");
    if (!skill) return;
    out.set("");
    state.set("going");
    const job = ask(kind, { system: instructions(skill), turns: [{ role: "user", text: props.text, images: [] }] }, (add) => out.set(out() + add));
    stop = job.stop;
    try {
      const done = await job.done;
      if (done.cut) throw new Error(say("太长，没有改完", "Too long to finish"));
      out.set(out().trim());
      state.set("done");
    } catch (error) { problem.set((error as Error).message); state.set("failed"); }
  };
  untracked(() => void run());
  cleanup(() => stop?.());
  // 改完再比，边出字边比会闪
  const parts = () => compare(words(props.text), words(out()), (a, b) => a === b);
  effect(() => setChrome({
    search: false, title: skill?.title ?? "", status: state() === "going" ? say("正在改", "Working") : state() === "failed" ? problem() : out() === props.text.trim() ? say("没有要改的", "Nothing to change") : say("划掉的是去掉的，加粗的是新的", "Struck out is removed, bold is new"),
    actions: state() === "done" ? [
      { title: say("替换选中的文字", "Replace the selection"), run: () => put(out()) },
      { title: say("复制", "Copy"), shortcut: "mod+shift+c", run: () => copyText(out()) },
      { title: say("再来一次", "Try again"), shortcut: "mod+r", run },
      { title: say("接着聊", "Continue in chat"), run: () => openCommand("chat", { text: out() }) },
    ] : state() === "failed" ? [{ title: say("再来一次", "Try again"), run }, { title: say("AI 设置", "AI settings"), run: () => openCommand("setup") }] : [],
  }));
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ padding: 20 }}>
        <Text accessibilityLabel={out()} style={{ fontSize: 14, lineHeight: 22, color: colors().text }}>
          <If when={state() === "done"} else={out()}>
            <Each of={parts()}>{(part) => <Text style={part().kind === "gone" ? { color: colors().sub, textDecorationLine: "line-through" } : part().kind === "new" ? { fontWeight: 700 } : {}}>{part().item}</Text>}</Each>
          </If>
        </Text>
      </View>
    </Scroll>
  );
}
tool({
  chat: { view: (input) => <Talk id={input.id} text={input.text} files={input.files} /> },
  selected: { async run() { const got = await selection.read(); await openCommand("chat", { text: got.text, files: got.files?.filter((f) => /\.(png|jpe?g|gif|webp|heic|tiff?)$/i.test(f)) }); } },
  history: { view: () => <History /> },
  setup: { view: () => <Setup /> },
  models: { view: (input) => <Models kind={(input.id ?? "openai") as Kind} /> },
  skills: { view: (input) => <Skills text={input.text} /> },
  skill: { view: (input) => <EditSkill id={input.id} /> },
  change: { view: (input) => <Change id={input.id ?? ""} text={input.text ?? ""} /> },
  fix: { run: () => start("fix") },
  polish: { run: () => start("polish") },
}, undefined, (id) => start(id));
