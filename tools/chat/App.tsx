import { ai, AiError, type AiJob, AiLine, AiTrouble, ask as question, Button, closePanel, colors, commands, copyText, Form, handleKeys, insert, List, openCommand, openWindow, page, say, screen, searchText, selection, setChrome, setSearchText, SettingGroup, SettingsPage, TextField, toast, tool } from "atlas-sdk";
import { cleanup, effect, resource, Scroll, type ScrollRef, signal, Text, untracked, View } from "nsh";
import { Input } from "nsh/base";
import { compare } from "../diff/diff";
import { nameOf } from "../shared/files";
import { Library } from "./Library";
import { isImage, options } from "./model";
import { Reply } from "./Reply";
import { all, builtIn, instructions, mine, type Skill, words } from "./skills";
import { changed, chats, drop, type Failure, talk } from "./talk";

/** `send` 是在 Atlas 的搜索框里打好、按 Tab 问的，不用再按一次回车。别的工具带不了它，见 `tools.open`。 */
function Talk(props: { id?: string; text?: string; files?: string[]; send?: boolean }) {
  const quote = signal(props.send ? "" : (props.text?.trim() ?? ""));
  const images = signal<string[]>(props.files ?? []);
  let scroll: ScrollRef | undefined;
  const { chat, turns, using, model, busy, ...one } = talk(props.id, () => setTimeout(() => scroll?.scrollToEnd({ animated: false }), 30));
  // 面板收起也接着答完；换到别的界面才停
  cleanup(() => one.stop());

  const send = async (typed: string) => {
    if (busy() || (!typed && !quote() && !images().length)) return;
    const [text, files, title] = [quote() && typed ? `${quote()}\n\n---\n\n${typed}` : quote() || typed, images(), typed || quote()];
    quote.set("");
    images.set([]);
    setSearchText("");
    await one.send(text, files, title);
  };
  const take = async () => {
    const got = await selection.read();
    if (got.text?.trim()) quote.set(got.text.trim());
    if (got.files?.length) images.set([...images(), ...got.files.filter(isImage)]);
    if (!got.text && !got.files?.length) toast(say("没有选中内容", "Nothing is selected"));
    await openCommand("chat", { id: chat()?.id, text: quote(), files: images() });
  };
  const shoot = async () => {
    // 先说要截，再收面板：面板一收，Atlas 就看不出用户正用着它了
    const wanted = screen.pick();
    closePanel();
    const shot = await wanted;
    await openCommand("chat", { id: chat()?.id, text: quote(), files: shot ? [...images(), shot.path] : images() });
  };
  if (props.send && props.text?.trim()) untracked(() => void one.send(props.text!.trim(), []));
  handleKeys((key) => { if (key === "enter") void send(searchText().trim()); });
  cleanup(() => handleKeys(undefined));
  effect(() => {
    const reply = [...turns()].reverse().find((t) => t.role === "assistant" && t.text);
    setChrome({
      placeholder: turns().length ? say("继续提问", "Ask a follow-up") : say("输入问题", "Ask anything"),
      status: busy() ? say("正在回答", "Answering") : [using()?.name, model()].filter(Boolean).join("  "),
      actions: [
        busy() ? { title: say("停止", "Stop"), shortcut: "mod+.", run: one.stop } : { title: say("发送", "Send"), run: () => send(searchText().trim()) },
        ...(reply && !busy() ? [{ title: say("复制回答", "Copy answer"), shortcut: "mod+shift+c", run: () => copyText(reply.text) }, { title: say("插入到光标处", "Insert at the cursor"), shortcut: "mod+shift+enter", run: () => put(reply.text) }, { title: say("重新回答", "Answer again"), shortcut: "mod+r", run: () => one.again() }] : []),
        { title: say("添加选中的内容", "Add selection"), run: take },
        { title: say("添加截图", "Add screenshot"), shortcut: "mod+shift+s", run: shoot },
        { title: say("新对话", "New chat"), shortcut: "mod+n", run: () => openCommand("chat") },
        { title: say("在窗口中继续", "Continue in a window"), shortcut: "mod+shift+o", run: () => openCommand("desk", { id: chat()?.id }) },
        { title: say("历史对话", "Past chats"), run: () => openCommand("history") },
        { title: say("设置", "Settings"), run: () => openWindow("setup") },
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
                <If when={turn().role === "user"} else={<Reply ink={colors()} text={turn().text} live={busy() && turn().id === turns().at(-1)?.id} />}>
                  <View style={{ alignSelf: "flex-end", maxWidth: 560, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 14, backgroundColor: colors().selected, gap: 4 }}>
                    <If when={turn().images.length}><Text style={{ fontSize: 12, color: colors().sub }}>{turn().images.map(nameOf).join("  ")}</Text></If>
                    <Text style={{ fontSize: 14, lineHeight: 20, color: colors().text }}>{turn().text}</Text>
                  </View>
                </If>
                <If when={busy() && turn().role === "assistant" && !turn().text}><Text style={{ fontSize: 13, color: colors().sub }}>{say("正在思考", "Thinking")}</Text></If>
                <If when={turn().failed}>{(why) => <AiTrouble panel error={why()} again={turn().id === turns().at(-1)?.id ? one.again : undefined} />}</If>
              </View>
            )}
          </Each>
          <If when={one.loaded() && !using() && !turns().length}>
            <View style={{ gap: 10 }}>
              <Text style={{ fontSize: 13, lineHeight: 19, color: colors().sub }}>{say("尚未连接 AI。可以使用已安装的 Claude Code 或 Codex 命令、ChatGPT 套餐、自己的密钥或本机模型。", "No AI is connected yet. You can use the Claude Code or Codex command, a ChatGPT plan, your own key or a local model.")}</Text>
              <Button title={say("连接 AI…", "Connect an AI…")} onPress={() => ai.connect()} />
            </View>
          </If>
        </View>
      </Scroll>
      <If when={quote() || images().length}>
        <View style={{ paddingHorizontal: 20, paddingVertical: 10, flexDirection: "row", alignItems: "center", gap: 10, borderTopWidth: 1, borderColor: colors().selected }}>
          <Text style={{ flex: 1, fontSize: 12, color: colors().sub, numberOfLines: 2 }}>{[say("将一并发送：", "Will be sent with your message: "), quote().slice(0, 200), images().map(nameOf).join("  ")].filter(Boolean).join(" ")}</Text>
          <Button title={say("移除", "Remove")} onPress={() => { quote.set(""); images.set([]); }} />
        </View>
      </If>
    </View>
  );
}
async function put(text: string): Promise<void> {
  if ((await insert({ text, restore: true })).copied) toast(say("已复制，按 ⌘V 粘贴", "Copied. Press ⌘V to paste"));
}
function History() {
  const found = resource(() => ({ typed: searchText(), n: changed() }), ({ typed }) => chats(typed));
  return (
    <List
      items={found() ?? []}
      loading={found.loading() && !found()}
      id={(c) => c.id}
      title={(c) => c.title}
      detail={(c) => `${c.name}  ${new Date(Number(c.at)).toLocaleDateString()}`}
      selectFirst={searchText() !== ""}
      placeholder={say("搜索标题和消息", "Search titles and messages")}
      empty={searchText() ? say("未找到结果", "Nothing found") : say("还没有对话", "No chats yet")}
      actions={(c) => [{ title: say("继续对话", "Continue"), run: () => openCommand("chat", { id: c.id }) }, { title: say("删除", "Delete"), shortcut: "mod+backspace", run: () => drop(c) }]}
      always={[{ title: say("新对话", "New chat"), shortcut: "mod+n", run: () => openCommand("chat") }]}
    />
  );
}
function Setup() {
  return (
    <SettingsPage>
      <SettingGroup title="AI">
        <AiLine note={say("用于新对话和技能。已开始的对话不受影响。", "Used for new chats and skills. Chats you already started keep theirs.")} />
        <View style={{ paddingVertical: 10, gap: 6 }}>
          <Text style={{ fontSize: 13, color: page().text }}>{say("应用于每次对话的要求", "Instructions for every chat")}</Text>
          <Input
            testID="system" multiline accessibilityLabel={say("应用于每次对话的要求", "Instructions for every chat")} value={options().system} onChange={({ value }) => void options.set({ system: value })}
            placeholder={say("可选。例如：回答简短，代码使用 TypeScript", "Optional. For example: keep it short, write code in TypeScript")}
            style={{ minHeight: 64, maxHeight: 160, padding: 10, borderRadius: 10, fontSize: 13, lineHeight: 19, color: page().text, placeholderColor: page().sub, backgroundColor: page().land }}
          />
        </View>
      </SettingGroup>
    </SettingsPage>
  );
}

function Skills(props: { text?: string }) {
  return (
    <List
      items={all().filter((s) => `${s.title} ${s.prompt}`.toLowerCase().includes(searchText().trim().toLowerCase()))}
      id={(s) => s.id}
      title={(s) => s.title}
      detail={(s) => (builtIn().some((b) => b.id === s.id) ? "" : say("自定", "Custom"))}
      preview={(s) => <View style={{ padding: 16 }}><Text style={{ fontSize: 13, lineHeight: 19, color: colors().text }}>{s.prompt}</Text></View>}
      selectFirst={searchText() !== ""}
      placeholder={say("搜索技能", "Search skills")}
      empty={say("未找到结果", "Nothing found")}
      actions={(s) => [
        { title: say("用于选中的文字", "Use on selection"), run: () => start(s.id, props.text) },
        ...(mine().some((m) => m.id === s.id) ? [
          { title: say("编辑", "Edit"), shortcut: "mod+e", run: () => openCommand("skill", { id: s.id }) },
          { title: say("删除", "Delete"), shortcut: "mod+backspace", run: async () => { if ((await question(say(`删除“${s.title}”？`, `Delete “${s.title}”?`), [say("删除", "Delete"), say("取消", "Cancel")])) === 0) { await commands.delete(s.id); await mine.set(mine().filter((m) => m.id !== s.id)); } } },
        ] : []),
      ]}
      always={[{ title: say("添加技能", "Add skill"), shortcut: "mod+n", run: () => openCommand("skill") }]}
    />
  );
}
function EditSkill(props: { id?: string }) {
  const old = mine().find((m) => m.id === props.id);
  const title = signal(old?.title ?? "");
  const prompt = signal(old?.prompt ?? "");
  effect(() => setChrome({ search: false, title: old?.title ?? say("新技能", "New skill"), actions: title().trim() && prompt().trim() ? [{ title: say("保存", "Save"), shortcut: "mod+s", run: async () => {
    const next: Skill = { id: old?.id ?? `my-${Date.now().toString(36)}`, title: title().trim(), prompt: prompt().trim() };
    await mine.set(old ? mine().map((m) => (m.id === old.id ? next : m)) : [...mine(), next]);
    if (!(await commands.save({ id: next.id, title: next.title, icon: "assets/skills.svg", keywords: ["ai"] }))) toast(say("技能已保存，但搜索中的命令数量已达上限", "Skill saved, but search has reached its command limit"));
    await openCommand("skills");
  } }] : [] }));
  return (
    <Form>
      <TextField testID="title" label={say("名称", "Name")} value={title()} onChange={(v) => title.set(v)} autoFocus />
      <TextField testID="prompt" label={say("如何处理选中的文字", "What to do with the selected text")} value={prompt()} onChange={(v) => prompt.set(v)} lines={6} placeholder={say("例如：改写为面向客户的更新说明，分点列出", "For example: turn this into customer release notes with bullets")} />
    </Form>
  );
}
async function start(id: string, given?: string): Promise<void> {
  await mine.ready;
  const text = given || (await selection.read()).text;
  if (!text?.trim()) return toast(say("请先选中一段文字", "Select some text first"), true);
  await openCommand("change", { id, text });
}
function Change(props: { id: string; text: string }) {
  const skill = all().find((s) => s.id === props.id);
  const out = signal("");
  const state = signal<"going" | "done" | "failed">("going");
  const problem = signal<Failure | null>(null);
  let job: AiJob | undefined;
  const run = async (link?: string) => {
    if (!skill) return;
    out.set("");
    state.set("going");
    try {
      job = ai.ask({ system: instructions(skill), turns: [{ role: "user", text: props.text }], size: "fast", link }, (add) => out.set(out() + add));
      const done = await job.done;
      if (done.stopped) return;
      if (done.cut) throw new AiError("long", say("内容过长，未能完成修改", "The text is too long to finish"), done.link);
      out.set(done.text.trim());
      state.set("done");
    } catch (error) { problem.set(error instanceof AiError ? error : { why: "other", message: (error as Error).message }); state.set("failed"); }
  };
  untracked(() => void run());
  cleanup(() => job?.stop());
  // 改完再比，边出字边比会闪
  const parts = () => compare(words(props.text), words(out()), (a, b) => a === b);
  effect(() => setChrome({
    search: false, title: skill?.title ?? "", status: state() === "going" ? say("正在修改", "Working") : state() === "failed" ? "" : out() === props.text.trim() ? say("无需修改", "Nothing to change") : say("删除线为删除的内容，粗体为新增的内容", "Strikethrough is removed, bold is new"),
    actions: state() === "done" ? [
      { title: say("替换选中的文字", "Replace selection"), run: () => put(out()) },
      { title: say("复制", "Copy"), shortcut: "mod+shift+c", run: () => copyText(out()) },
      { title: say("重试", "Try again"), shortcut: "mod+r", run: () => run() },
      { title: say("在对话中继续", "Continue in chat"), run: () => openCommand("chat", { text: out() }) },
    ] : state() === "failed" ? [{ title: say("重试", "Try again"), run: () => run() }] : [],
  }));
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ padding: 20, gap: 14 }}>
        <If when={state() === "failed" ? problem() : null}>{(why) => <AiTrouble panel error={why()} again={run} />}</If>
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
  chat: { view: (input) => <Talk id={input.id} text={input.text} files={input.files} send={input.args?.send === "yes"} /> },
  desk: { window: { title: () => say("AI 对话", "AI chat"), width: 1040, height: 720, minWidth: 720, minHeight: 480, view: (input) => <Library id={input.id} text={input.text} files={input.files} /> } },
  selected: { async run() { const got = await selection.read(); await openCommand("chat", { text: got.text, files: got.files?.filter(isImage) }); } },
  history: { view: () => <History /> },
  setup: { window: { title: () => say("AI 对话设置", "AI chat settings"), width: 580, height: 680, minWidth: 480, minHeight: 420, view: () => <Setup /> } },
  skills: { view: (input) => <Skills text={input.text} /> },
  skill: { view: (input) => <EditSkill id={input.id} /> },
  change: { view: (input) => <Change id={input.id ?? ""} text={input.text ?? ""} /> },
  fix: { run: () => start("fix") },
  polish: { run: () => start("polish") },
}, undefined, (id) => start(id), () => openWindow("setup"));
