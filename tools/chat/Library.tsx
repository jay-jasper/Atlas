// AI 对话的大窗口：左边是以前的对话，中间像写信一样一问一答，下面写。
import { accent, Act, ai, AiTrouble, copyText, Desk, DeskBar, fade, files as dialogs, inkOn, Nothing, openWindow, page, perform, program, say, SearchBox, SideHead, SideItem } from "atlas-sdk";
import { cleanup, effect, type InputRef, keymap, resource, Scroll, type ScrollRef, signal, Text, untracked, View } from "nsh";
import { Input } from "nsh/base";
import { Menu } from "nsh/desktop";
import { nameOf, pathOf } from "../shared/files";
import { isImage } from "./model";
import { Reply } from "./Reply";
import { all } from "./skills";
import { spanOf } from "./spans";
import { type Chat, changed, chats, drop, rename, type Row, talk } from "./talk";

/** 一行字别太长，读着累。 */
const WIDE = 680;
const spanName = (n: number) => [say("今天", "Today"), say("最近七天", "Last 7 days"), say("更早", "Earlier")][n]!;

interface LibraryProps {
  id?: string;
  text?: string;
  files?: string[];
}
export function Library(props: LibraryProps) {
  /** 开着哪个对话；`n` 变了就重开，新对话没有编号。 */
  const open = signal<{ id?: string; n: number }>({ id: props.id, n: 0 });
  const find = signal("");
  const list = resource(() => ({ typed: find(), n: changed() }), ({ typed }) => chats(typed));
  /** 新对话说了第一句才有编号，侧栏靠它认出是哪个。 */
  const now = signal(props.id);
  const go = (id?: string) => {
    open.update(({ n }) => ({ id, n: n + 1 }));
    now.set(id);
  };
  const spans = () => [0, 1, 2].map((n) => ({ n, chats: (list() ?? []).filter((c) => spanOf(Number(c.at)) === n) })).filter((s) => s.chats.length);
  const here = { when: "always", scope: "window" } as const;
  keymap.bind("mod+n", () => go(), here);
  return (
    <Desk
      sideWidth={236}
      side={
        <>
          <View style={{ flexDirection: "row", gap: 8, marginBottom: 6 }}>
            <View style={{ flex: 1 }}><SearchBox label={say("搜说过的话", "Search chats")} value={find()} onChange={find.set} /></View>
            <Act bare symbol="square.and.pencil" title={say("新对话", "New chat")} onPress={() => go()} />
          </View>
          <Each of={spans()} key={(s) => s.n}>
            {(span) => (
              <>
                <SideHead>{spanName(span().n)}</SideHead>
                <Each of={span().chats} key={(c) => c.id}>
                  {(c) => <SideItem title={c().title} on={now() === c().id} onPress={() => go(c().id)} />}
                </Each>
              </>
            )}
          </Each>
          <If when={list() && !list()!.length}><Text style={{ padding: 10, fontSize: 12, lineHeight: 18, color: page().sub }}>{find() ? say("没有找到", "Nothing found") : say("聊过的会在这里", "Your chats show up here")}</Text></If>
        </>
      }
    >
      <Each of={[open()]} key={(o) => o.n}>
        {(o) => <Talk id={o().id} text={o().n ? undefined : props.text} files={o().n ? undefined : props.files} started={(id) => now.set(id)} gone={() => go()} />}
      </Each>
    </Desk>
  );
}

function Talk(props: LibraryProps & { started: (id: string) => void; gone: () => void }) {
  const draft = signal(props.text ?? "");
  const images = signal((props.files ?? []).filter(isImage));
  const naming = signal<string | null>(null);
  let scroll: ScrollRef | undefined;
  let box: InputRef | undefined;
  /** 用户往上翻着看的时候，不把他拽回最下面。 */
  let atEnd = true;
  const one = talk(props.id, () => void setTimeout(() => atEnd && scroll?.scrollToEnd({ animated: false }), 30));
  cleanup(() => one.stop());
  effect(() => {
    const id = one.chat()?.id;
    if (id) untracked(() => props.started(id));
  });
  const send = () => {
    const [text, files] = [draft().trim(), images()];
    if (one.busy() || (!text && !files.length)) return;
    draft.set("");
    images.set([]);
    atEnd = true;
    void perform(() => one.send(text, files));
  };
  const add = (files: string[]) => images.set([...new Set([...images(), ...files.filter(isImage)])]);
  const pick = async () => add(await dialogs.pick({ many: true, files: true }));
  const shoot = async () => {
    const file = await program.json<string>("chat", ["shot"], { seconds: 300 });
    if (file) add([file]);
  };
  const choose = async () => {
    const [links, now] = [await ai.links(), one.using()];
    if (!links.length) return ai.connect();
    void Menu.popup([
      ...links.map((link) => ({ label: link.name, checked: now?.id === link.id, enabled: !one.busy(), onSelect: () => one.use(link) })),
      { type: "separator" as const },
      ...(now && !one.busy() ? [{ label: say("换一个模型", "Change the model"), onSelect: () => void perform(pickModel) }] : []),
      { label: say("设置", "Settings"), onSelect: () => void openWindow("setup") },
    ]);
  };
  const pickModel = async () => {
    const link = one.using()!;
    const models = await ai.models(link.id);
    void Menu.popup([
      { label: say("用平时的", "The usual one"), checked: !one.model(), onSelect: () => one.use(link) },
      { type: "separator" as const },
      ...models.map((model) => ({ label: model.name, checked: one.model() === model.id, onSelect: () => one.use(link, model.id) })),
    ]);
  };
  const skill = () => void Menu.popup(all().map((s) => ({ label: s.title, onSelect: () => { draft.set(`${s.prompt}\n\n${draft()}`); box?.focus(); } })));
  const here = { when: "always", scope: "window" } as const;
  keymap.bind("mod+enter", send, here);
  keymap.bind("mod+.", () => one.stop(), here);
  const save = (chat: Chat) => {
    const title = naming();
    naming.set(null);
    if (title !== null) void perform(() => rename(chat, title));
  };
  return (
    <View style={{ flex: 1 }} onFileDrop={({ uris }) => add(uris.map(pathOf))}>
      <DeskBar title={say("AI 对话", "AI chat")} note={one.using()?.name ?? ""}>
        <Act title={one.model() || (one.using() ? say("换一个 AI", "Change AI") : say("接一个 AI", "Connect an AI"))} symbol="cpu" onPress={() => perform(choose)} />
        <If when={one.chat()}>
          {(chat) => <Act bare symbol="trash" title={say("删除这个对话", "Delete this chat")} onPress={() => perform(async () => { if (await drop(chat())) props.gone(); })} />}
        </If>
      </DeskBar>
      <If
        when={one.turns().length}
        else={
          <If when={one.loaded()}>
            <Nothing symbol="bubble.left.and.text.bubble.right" title={say("想问什么", "What’s on your mind?")} note={one.using() ? undefined : say("先接一个 AI：本机装的命令、ChatGPT 套餐、自己的密钥，或者本机的模型", "Connect an AI first: a command on this Mac, a ChatGPT plan, your own key, or a local model")}>
              <If when={!one.using()}><Act strong title={say("去接入", "Connect an AI")} onPress={() => ai.connect()} /></If>
            </Nothing>
          </If>
        }
      >
        <Scroll
          ref={(node: ScrollRef) => (scroll = node)}
          onScroll={({ offset, contentSize, size }) => (atEnd = contentSize.height - offset.y - size.height < 60)}
          style={{ flex: 1 }}
        >
          <View style={{ alignItems: "center", paddingHorizontal: 28, paddingTop: 8, paddingBottom: 28 }}>
            <View style={{ width: "100%", maxWidth: WIDE, gap: 22 }}>
              <If when={one.chat()}>
                {(chat) => (
                  <Input
                    autoCorrect={false}
                    accessibilityLabel={say("对话的名字", "Chat name")}
                    value={naming() ?? chat().title}
                    onChange={({ value }) => naming.set(value)}
                    onBlur={() => save(chat())}
                    onSubmit={() => save(chat())}
                    style={{ height: 38, fontSize: 24, fontWeight: 700, color: page().text }}
                  />
                )}
              </If>
              <Each of={one.turns()} key={(t) => t.id}>
                {(turn) => <Turn turn={turn()} live={one.busy() && turn().id === one.turns().at(-1)?.id} last={turn().id === one.turns().at(-1)?.id} again={one.again} />}
              </Each>
            </View>
          </View>
        </Scroll>
      </If>
      <View style={{ alignItems: "center", paddingHorizontal: 28, paddingBottom: 20 }}>
        <View style={{ width: "100%", maxWidth: WIDE + 24, padding: 8, borderRadius: 22, backgroundColor: page().water, boxShadow: "0 4px 22px rgba(0, 0, 0, 0.10)" }}>
          <If when={images().length}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, padding: 4 }}>
              <Each of={images()} key={(f) => f}>{(file) => <Act title={nameOf(file())} symbol="xmark" onPress={() => images.set(images().filter((f) => f !== file()))} />}</Each>
            </View>
          </If>
          <Input
            ref={(node) => (box = node)}
            multiline
            accessibilityLabel={say("要问的", "Your message")}
            placeholder={one.turns().length ? say("接着问，按 ⌘回车发送", "Ask a follow-up. ⌘Return sends") : say("写点什么，按 ⌘回车发送", "Write something. ⌘Return sends")}
            value={draft()}
            onChange={({ value }) => draft.set(value)}
            style={{ minHeight: 56, maxHeight: 200, paddingHorizontal: 10, paddingVertical: 8, fontSize: 14, lineHeight: 21, color: page().text, placeholderColor: page().sub }}
          />
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Act bare symbol="paperclip" title={say("带上图片", "Add images")} onPress={() => perform(pick)} />
            <Act bare symbol="viewfinder" title={say("带上截图", "Add a screenshot")} onPress={() => perform(shoot)} />
            <Act bare symbol="wand.and.stars" title={say("用一个技能", "Use a skill")} onPress={skill} />
            <View style={{ flex: 1 }} />
            <If when={one.busy()} else={<Act strong symbol="arrow.up" title={say("发送", "Send")} disabled={!draft().trim() && !images().length} onPress={send} />}>
              <Act symbol="stop.fill" title={say("停下", "Stop")} onPress={one.stop} />
            </If>
          </View>
        </View>
      </View>
    </View>
  );
}

function Turn(props: { turn: Row; live: boolean; last: boolean; again: (link?: string) => Promise<void> }) {
  const turn = () => props.turn;
  return props.turn.role === "user" ? (
    <View style={{ alignSelf: "flex-end", maxWidth: "82%", paddingHorizontal: 16, paddingVertical: 10, gap: 4, borderRadius: 20, backgroundColor: accent() }}>
      <If when={turn().images.length}><Text style={{ fontSize: 12, color: inkOn(accent()) }}>{turn().images.map(nameOf).join("  ")}</Text></If>
      <If when={turn().text}><Text style={{ userSelect: "text", fontSize: 14, lineHeight: 21, color: inkOn(accent()) }}>{turn().text}</Text></If>
    </View>
  ) : (
    <View style={{ gap: 8 }}>
      <If when={turn().text}><Reply text={turn().text} live={props.live} ink={{ text: page().text, land: page().selected }} /></If>
      <If when={props.live && !turn().text}><Text style={{ fontSize: 14, color: page().sub }}>{say("在想", "Thinking")}</Text></If>
      <If when={turn().failed}>
        {(why) => (
          <View style={{ padding: 12, borderRadius: 14, backgroundColor: fade(accent(), 0.1) }}>
            <AiTrouble error={why()} again={props.last ? props.again : undefined} />
          </View>
        )}
      </If>
      <If when={!props.live}>
        <View style={{ marginLeft: -7, flexDirection: "row" }}>
          <If when={turn().text}>
            <Act bare symbol="doc.on.doc" title={say("复制回答", "Copy the answer")} onPress={() => perform(() => copyText(turn().text))} />
          </If>
          <If when={props.last}><Act bare symbol="arrow.clockwise" title={say("重新回答", "Answer again")} onPress={() => perform(() => props.again())} /></If>
        </View>
      </If>
    </View>
  );
}
