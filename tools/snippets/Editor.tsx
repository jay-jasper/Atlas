// 片段库右边：改一条。只有五块：名字、缩写、正文、变量、展开以后。不常改的收在“更多”里，改了自动存。
import { accent, Act, AppsSetting, BAR, page, perform, say, saveSetting, setting, Symbol, Toggle } from "atlas-sdk";
import { cleanup, computed, effect, type JSX, keymap, Scroll, signal, Storage, Text, untracked, View } from "nsh";
import { Input, TextView, TitleBar } from "nsh/base";
import { codeless } from "./codeless";
import { strangers } from "./fill";
import { Knobs, tuned } from "./Knobs";
import { Pieces } from "./Pieces";
import { appsHere, appsOf, byId, type Draft, draftOf, EMPTY, LONGEST, pin, save, settle, type Snippet, taken, tagsOf } from "./store";
import { adopt, blanks } from "./tokens";
import { sample, TryBox } from "./TryBox";
import { wordy } from "./typed";
import { explain, keywordNote, refusal, strange, USUAL, variables } from "./words";

const from = (s?: Snippet): Draft => (s ? draftOf(s) : EMPTY);
const same = (a: Draft, b: Draft) => (Object.keys(EMPTY) as (keyof Draft)[]).every((key) => a[key] === b[key]);
const blank = (d: Draft) => !d.name && !d.body && !d.keyword && !d.tags;
/** 还没存进去的：缩写重了、太长、没存成。切走再回来还在。 */
export const unsaved = new Map<string, Draft>();
/** 一条一条存，后写的不会被先写的盖掉。 */
let writing: Promise<unknown> = Promise.resolve();
export const write = (id: string, draft: Draft) => {
  const done = writing.then(() => save(draft, id));
  writing = done.catch(() => undefined);
  return done;
};

const DECLINED = "declined";
/** 问过是不是要填的、用户说不用的那几条，不再问。 */
const declined = signal<string[]>([]);
export const loadDeclined = async () => void declined.set(JSON.parse((await Storage.getItem(DECLINED)) ?? "[]") as string[]);
const decline = (id: string) => {
  declined.update((all) => [...all, id]);
  void Storage.setItem(DECLINED, JSON.stringify(declined()));
};

const PAUSE = 500;
/**
 * 只在哪些应用里展开。选应用的零件只认清单里的一项设置，所以借一项来用：先放进这条的，等它到了再跟着变。
 * 系统的选择窗口开着时能切到别的片段，所以两项轮着借，选好的记到借它的那一条，不是现在开着的那条。
 * shortcut: 选择窗口开着时连着打开另外两条的这一格，还是会记错；SDK 有了能直接给值的选应用零件，就换掉。
 */
const SLOTS = ["editing", "editing-2"];
const lent = new Map<string, { owner: string; value: string; here: boolean }>();
/** 开着的那条自己收，好和没存的字一起存。 */
const takers = new Map<string, (apps: string) => void>();
let turn = 0;
const listed = (slot: string) => (setting<string[] | undefined>(slot) ?? []).join("\n");
/** 在 `Library` 里跑，片段切走了它还在。 */
export function watchApps(): void {
  for (const slot of SLOTS) effect(() => {
    const next = listed(slot);
    untracked(() => {
      const one = lent.get(slot);
      if (!one) return;
      if (!one.here) return void (one.here = next === one.value);
      if (next === one.value) return;
      one.value = next;
      const take = takers.get(one.owner);
      if (take) return take(next);
      const old = byId(one.owner);
      if (old) void perform(() => write(one.owner, { ...from(old), apps: next }));
    });
  });
}
function OnlyIn(props: { id: string; apps: string }) {
  const [owner, wanted] = untracked(() => [props.id, props.apps] as const);
  const slot = SLOTS[turn++ % SLOTS.length]!;
  const here = untracked(() => listed(slot)) === wanted;
  lent.set(slot, { owner, value: wanted, here });
  if (!here) void saveSetting(slot, appsOf({ apps: wanted }));
  return (
    <View style={{ flex: 1, gap: 7 }}>
      <AppsSetting id={slot} label={say("仅在以下应用中展开", "Expand only in these apps")} />
      <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{say("留空则在所有应用中展开。缩写相同时，指定了应用的片段优先", "Leave it empty to expand everywhere. If two snippets share a keyword, the one with apps takes priority")}</Text>
    </View>
  );
}

export interface EditorProps {
  id: string;
  /** 一打开就停在哪一格，用户点了“加缩写”或者“新建”才有。 */
  aim?: "keyword" | "body";
  insert: (id: string) => Promise<void>;
  copy: (draft: Draft) => Promise<void>;
  twin: (draft: Draft) => Promise<void>;
  drop: (id: string) => Promise<void>;
  open: (id: string) => void;
  /** 回到整张表。 */
  back: () => void;
}
export function Editor(props: EditorProps) {
  const { id } = props;
  const stored = () => byId(id);
  /** 数据库里应该是什么样，用来认出别的电脑同步来的改动。 */
  let wrote = from(stored());
  const kept = signal(wrote);
  const draft = signal(unsaved.get(id) ?? kept());
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = async () => {
    clearTimeout(timer);
    const now = draft();
    if (now === kept() || (blank(now) && !stored())) return;
    unsaved.set(id, now);
    if (now.body.length > LONGEST) return;
    const refused = refusal(now.keyword, id, now.apps) !== null;
    const next = settle({ ...now, keyword: refused ? (stored()?.keyword ?? "") : now.keyword });
    if (!stored() || !same(next, from(stored()))) await write(id, next);
    wrote = next;
    kept.set(now);
    if (!refused && unsaved.get(id) === now) unsaved.delete(id);
  };
  const set = (part: Partial<Draft>) => {
    draft.update((now) => ({ ...now, ...part }));
    clearTimeout(timer);
    timer = setTimeout(() => void perform(flush), PAUSE);
  };
  takers.set(id, (apps) => set({ apps }));
  cleanup(() => {
    takers.delete(id);
    void untracked(() => perform(flush));
  });
  effect(() => {
    const now = stored();
    untracked(() => {
      if (!now || draft() !== kept() || same(from(now), wrote)) return;
      wrote = from(now);
      kept.set(wrote);
      draft.set(wrote);
    });
  });
  const uuid = crypto.randomUUID().toUpperCase();
  const seen = computed(() => {
    try {
      return sample(draft(), uuid);
    } catch (error) {
      return { wrong: explain(error) };
    }
  });
  const wrong = () => {
    const { wrong: loop } = seen() as { wrong?: string };
    const odd = strangers(draft().body);
    return loop ?? (odd.length ? strange(odd) : undefined);
  };
  const asking = () => (declined().includes(id) ? [] : blanks(draft().body));
  const long = () => draft().body.length > LONGEST;
  const state = () =>
    long() ? say(`${draft().body.length} 个字符，最多 ${LONGEST} 个，超出上限，未保存`, `${draft().body.length} characters. The limit is ${LONGEST}, so this isn’t saved`)
      : draft() !== kept() ? say("正在编辑", "Editing")
      : refusal(draft().keyword, id, draft().apps) ? say("缩写未保存", "Keyword not saved")
      : stored() ? say("已保存", "Saved") : "";
  const after = (run: () => Promise<unknown>) => perform(async () => {
    await flush();
    await run();
  });
  const here = { when: "always", scope: "window" } as const;
  keymap.bind("mod+s", () => void perform(flush), here);
  keymap.bind("mod+d", () => blank(draft()) || void after(() => props.twin(draft())), here);
  keymap.bind("mod+shift+c", () => !draft().body || void perform(() => props.copy(draft())), here);
  const insertIt = () => void after(() => props.insert(id));
  keymap.bind("mod+enter", () => blank(draft()) || insertIt(), here);
  const text = codeless(() => draft().body, (body) => set({ body }));
  const more = signal(false);
  const all = signal(false);
  /** 窗口矮的时候，改变量那一格顶替加变量的按钮，正文才看得见。 */
  const low = signal(false);
  const tight = () => low() && tuned(text) !== undefined;
  const refused = () => refusal(draft().keyword, id, draft().apps);
  const rival = () => (refused() ? taken({ keyword: draft().keyword.trim(), apps: draft().apps }, id) : undefined);
  const lettered = () => /[a-z]/i.test(draft().keyword);
  /** 收起来的那几样里改过的，写成一句。 */
  const changed = () => [
    tagsOf(draft()).map((tag) => `#${tag}`).join(" "), draft().rich && say("带格式", "Formatted"),
    draft().keyword && appsOf(draft()).length > 0 && (appsHere(draft()).length ? say(`仅在 ${appsHere(draft()).length} 个应用中`, `Limited to apps: ${appsHere(draft()).length}`) : say("仅限定了另一系统的应用，在此系统中均会展开", "Limited to apps on another system. Expands everywhere here")), lettered() && draft().cased && say("匹配大小写", "Matches case"),
  ].filter(Boolean).join(say("，", ", "));

  return (
    <View onLayout={({ bounds }) => low.set(bounds.size.height < LOW)} style={{ flex: 1 }}>
      <TitleBar style={{ height: BAR, paddingLeft: 24, paddingRight: 14, gap: 4, alignItems: "center" }}>
        <Act bare title={say("返回完整列表", "Back to full list")} symbol="chevron.left" onPress={props.back} />
        <Text role="status" style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{state()}</Text>
        <Act strong title={say("插入", "Insert")} symbol="arrow.turn.down.left" disabled={!draft().body || long()} onPress={insertIt} />
        <Act bare title={say("复制", "Copy")} symbol="doc.on.doc" disabled={!draft().body} onPress={() => perform(() => props.copy(draft()))} />
        <Act bare title={say("复制为新片段", "Duplicate")} symbol="plus.square.on.square" disabled={blank(draft())} onPress={() => after(() => props.twin(draft()))} />
        <Act bare title={stored()?.pinned ? say("取消置顶", "Unpin") : say("置顶", "Pin")} symbol={stored()?.pinned ? "pin.fill" : "pin"} on={stored()?.pinned === 1} disabled={!stored()} onPress={() => after(() => pin(id, !stored()?.pinned))} />
        <Act bare title={say("删除", "Delete")} symbol="trash" onPress={() => after(() => props.drop(id))} />
      </TitleBar>
      <View style={{ paddingHorizontal: 32, paddingTop: 4 }}>
        <Input
          testID="name"
          autoCorrect={false}
          accessibilityLabel={say("名称", "Name")}
          placeholder={settle({ ...draft(), name: "" }).name || say("名称", "Name")}
          value={draft().name}
          onChange={({ value }) => set({ name: value })}
          style={{ height: 36, fontSize: 24, fontWeight: 700, color: page().text, placeholderColor: page().sub }}
        />
        <View style={{ marginTop: 4, height: 30, flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Input
            testID="keyword" autoFocus={props.aim === "keyword"} autoCorrect={false} autoCapitalize="none" accessibilityLabel={say("缩写", "Keyword")} placeholder={say("添加缩写，例如 ;dz", "Keyword, such as ;addr")}
            value={draft().keyword} onChange={({ value }) => set({ keyword: value })}
            style={{ flex: 1, height: 28, fontSize: 15, fontWeight: 600, fontFamily: "ui-monospace", color: accent(), placeholderColor: page().sub }}
          />
          <If when={!more()}><Text style={{ maxWidth: 260, flexShrink: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{changed()}</Text></If>
          <Act title={say("更多", "More")} symbol={more() ? "chevron.up" : "chevron.down"} on={more()} onPress={() => more.update((on) => !on)} />
        </View>
        <If when={keywordNote(draft().keyword, id, draft().apps)}>
          {(note) => (
            <View style={{ marginTop: 4, minHeight: 28, flexDirection: "row", alignItems: "center", gap: 7 }}>
              <If when={refused()}><Symbol name="exclamationmark.triangle.fill" size={13} color={accent()} /></If>
              <Text testID="keyword-note" style={{ flexShrink: 1, fontSize: 12, lineHeight: 17, fontWeight: refused() ? 600 : 400, color: refused() ? page().text : page().sub }}>{refused() ? say(`${note()}，缩写未保存`, `${note()}, so it isn’t saved`) : note()}</Text>
              <If when={rival()}>{(one) => <Act title={say("查看该片段", "Show")} onPress={() => props.open(one().id)} />}</If>
            </View>
          )}
        </If>
        <If when={more()}>
          <View style={{ marginTop: 6, paddingVertical: 12, paddingHorizontal: 14, gap: 12, borderRadius: 10, backgroundColor: page().water }}>
            <Extra label={say("标签", "Tags")}>
              <Input testID="tags" autoCorrect={false} autoCapitalize="none" accessibilityLabel={say("标签", "Tags")} placeholder={say("用逗号分隔", "Separate with commas")} value={draft().tags} onChange={({ value }) => set({ tags: value })} style={{ flex: 1, height: 26, paddingHorizontal: 9, borderRadius: 7, fontSize: 13, color: page().text, placeholderColor: page().sub, backgroundColor: page().selected }} />
            </Extra>
            <Extra label={say("带格式", "Formatted")}>
              <Toggle bare label={say("带格式", "Formatted")} value={draft().rich} onChange={(rich) => set({ rich })} />
              <Text style={{ flex: 1, fontSize: 12, lineHeight: 17, color: page().sub }}>{say("**粗体**、*斜体*、[文字](网址)、# 标题、- 列表", "**bold**, *italic*, [text](link), # heading, - list")}</Text>
            </Extra>
            <If when={draft().keyword}>
              <If when={lettered()}>
                <Extra label={say("大小写", "Case")}>
                  <Toggle bare label={say("匹配输入的大小写", "Match the case I type")} value={draft().cased} onChange={(cased) => set({ cased })} />
                  <Text style={{ flex: 1, fontSize: 12, lineHeight: 17, color: page().sub }}>{say("缩写大写时，结果也大写", "Type the keyword in capitals to capitalize the text")}</Text>
                </Extra>
              </If>
              <Extra label={say("应用", "Apps")}><OnlyIn id={id} apps={draft().apps} /></Extra>
            </If>
          </View>
        </If>
      </View>
      <View style={{ height: 1, marginTop: 10, marginHorizontal: 32, backgroundColor: page().shore }} />
      <Input
        testID="body"
        ref={text.handle}
        multiline
        autoFocus={props.aim === "body"}
        autoCorrect={false}
        autoCapitalize="none"
        accessibilityLabel={say("内容", "Text")}
        placeholder={say("输入内容。点击下方的变量即可插入", "Enter some text. Click a placeholder below to add it")}
        value={text.shown()}
        onChange={({ value }) => text.change(value)}
        onSelectionChange={text.moved}
        style={{ flex: 3, minHeight: 0, paddingHorizontal: 32, paddingVertical: 12, fontSize: 15, lineHeight: 25, color: page().text, placeholderColor: page().sub }}
      />
      <Knobs text={text} id={id} />
      <View style={{ display: tight() ? "none" : "flex", paddingHorizontal: 32, paddingVertical: 10, flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        <Each of={variables().slice(0, all() ? undefined : USUAL)} key={(one) => one.code}>{(one) => <Act title={one().title} symbol="plus" onPress={() => text.add(one().code)} />}</Each>
        <Act bare title={all() ? say("收起", "Fewer") : say("更多变量", "More placeholders")} symbol={all() ? "chevron.left" : "ellipsis"} onPress={() => all.update((on) => !on)} />
      </View>
      <If when={tight()}><View style={{ height: 10 }} /></If>
      <Proof low={low()} draft={draft()} keyword={refused() ? "" : draft().keyword.trim()} of={seen()} wrong={wrong()} asking={asking()} decline={() => decline(id)} adopt={() => set({ body: adopt(draft().body) })} />
    </View>
  );
}

const LOW = 620;
const Extra = (props: { label: string; children?: JSX.Element }) => (
  <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
    <Text style={{ width: 52, fontSize: 12, color: page().sub }}>{props.label}</Text>
    {props.children}
  </View>
);

/** 预览就是试打的地方：平时是展开以后的样子，点进去能打，点到外面又变回来。 */
function Proof(props: { low: boolean; draft: Draft; keyword: string; of: Seen; wrong?: string; /** 认出来的别的软件的写法。 */ asking: string[]; adopt: () => void; decline: () => void }) {
  const trying = signal(false);
  const can = () => Boolean(props.keyword && props.draft.body);
  const waits = () => (setting("when") ?? "now") !== "now" || (wordy(props.keyword[0]!) && setting("inside") !== true);
  const hint = () => (!can() ? "" : !trying() ? say(`点击后输入 ${props.keyword} 试用`, `Click and type ${props.keyword} to try it`) : waits() ? say("输入后按空格", "Then press Space") : props.draft.rich ? say("此处仅显示文字，插入时包含格式", "Plain here, formatted when inserted") : "");
  return (
    <View style={{ flex: 2, minHeight: props.low ? 104 : 150, borderTopWidth: 1, borderColor: page().shore, backgroundColor: page().water }}>
      <View style={{ paddingTop: 12, paddingHorizontal: 32, flexDirection: "row", gap: 12 }}>
        <Text role="header" style={{ flex: 1, fontSize: 12, fontWeight: 600, color: page().sub }}>{say("展开效果", "When it expands")}</Text>
        <Text style={{ fontSize: 12, numberOfLines: 1, color: page().sub }}>{hint()}</Text>
      </View>
      <If when={trying() && can()} else={
        <Scroll style={{ flex: 1 }}>
          <View
            role={can() ? "button" : undefined}
            accessibilityLabel={can() ? say(`输入 ${props.keyword} 试用`, `Type ${props.keyword} to try it`) : undefined}
            onPress={can() ? () => trying.set(true) : undefined}
            style={{ minHeight: 100, paddingHorizontal: 32, paddingTop: 8, paddingBottom: 18, gap: 10 }}
          >
            <Shown of={props.of} />
          </View>
        </Scroll>
      }>
        <TryBox label={say(`在此输入 ${props.keyword}`, `Type ${props.keyword} here`)} all={() => [{ keyword: props.keyword, draft: props.draft }]} leave={() => trying.set(false)} />
      </If>
      <If when={props.wrong}>{(why) => <Text style={{ paddingHorizontal: 32, paddingBottom: 12, fontSize: 12, lineHeight: 18, color: page().text }}>{why()}</Text>}</If>
      <If when={props.asking.length}>
        <View style={{ paddingLeft: 32, paddingRight: 14, paddingBottom: 12, flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={{ flexShrink: 1, fontSize: 12, numberOfLines: 1, color: page().text }}>{say(`${props.asking.slice(0, 3).join("、")} 是需要填写的内容吗？`, `Should ${props.asking.slice(0, 3).join(", ")} be filled in each time?`)}</Text>
          <Act title={say("改为插入前填写", "Ask me each time")} onPress={props.adopt} />
          <Act bare title={say("否", "No")} symbol="xmark" onPress={props.decline} />
        </View>
      </If>
    </View>
  );
}

type Seen = ReturnType<typeof sample> | { wrong: string };
function Shown(props: { of: Seen }) {
  const html = () => ("html" in props.of ? props.of.html : undefined);
  return (
    <If when={html()} else={<Text testID="seen" style={{ fontSize: 14, lineHeight: 23, color: page().text }}><Pieces of={"pieces" in props.of ? props.of.pieces : []} /></Text>}>
      {(source) => <TextView html={source()} styles={{ root: { fontSize: 14, lineHeight: 23, color: page().text }, link: { color: accent() } }} />}
    </If>
  );
}
