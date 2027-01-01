// 会议记录的窗口：左边是以前的会，中间是谁说了什么，右边是自己边听边写的。没在记也没点开哪一场，就是开始前的那一页。
import { accent, Act, audio, Choices, clipboard, copyText, Desk, DeskBar, fade, Field, files, page, perform, say, SearchBox, SideHead, SideItem, Symbol, TextField, toast, Toggle, tools } from "atlas-sdk";
import { cleanup, effect, keymap, resource, Scroll, type ScrollRef, signal, Text, untracked, View } from "nsh";
import { Input } from "nsh/base";
import { spanOf } from "../chat/spans";
import { FixTable } from "../shared/FixTable";
import { Download } from "../shared/models";
import { SpeechLanguage } from "../shared/speech";
import { clock } from "../shared/units";
import { change, changed, drop, fixes, live, meetings, model, options, pause, read, start, stop } from "./session";
import { dayText, lengthOf, markdown, question, turns, type Who, whoName } from "./text";

const spanName = (n: number) => [say("今天", "Today"), say("最近七天", "Last 7 days"), say("更早", "Earlier")][n]!;
/** 每秒走一下，给计时用。 */
function ticking() {
  const now = signal(Date.now());
  const timer = setInterval(() => now.set(Date.now()), 1000);
  cleanup(() => clearInterval(timer));
  return now;
}

export function Library(props: { id?: string }) {
  /** 开着哪一场；空的是开始页。 */
  const open = signal(props.id ?? live()?.id ?? "");
  const find = signal("");
  const list = resource(() => ({ typed: find(), n: changed() }), ({ typed }) => meetings(typed));
  // 开始记了就跳到这一场
  effect(() => {
    const id = live()?.id;
    if (id) untracked(() => open.set(id));
  });
  // 要先下载时，在开始页问；窗口关了就不下了，免得没人看着时自己开始记
  effect(() => { if (model.now()) untracked(() => open.set("")); });
  cleanup(model.stop);
  const spans = () => [0, 1, 2].map((n) => ({ n, all: (list() ?? []).filter((m) => spanOf(m.began) === n) })).filter((s) => s.all.length);
  keymap.bind("mod+n", () => open.set(live()?.id ?? ""), { when: "always", scope: "window" });
  return (
    <Desk
      sideWidth={236}
      side={
        <>
          <View style={{ flexDirection: "row", gap: 8, marginBottom: 6 }}>
            <View style={{ flex: 1 }}><SearchBox label={say("搜索会议内容", "Search what was said")} value={find()} onChange={find.set} /></View>
            <Act bare symbol="plus" title={say("新建会议记录", "New meeting")} onPress={() => open.set(live()?.id ?? "")} />
          </View>
          <Each of={spans()} key={(s) => s.n}>
            {(span) => (
              <>
                <SideHead>{spanName(span().n)}</SideHead>
                <Each of={span().all} key={(m) => m.id}>
                  {(m) => <SideItem title={m().title} count={m().ended === null ? say("记录中", "Live") : lengthOf(m())} on={open() === m().id} onPress={() => open.set(m().id)} />}
                </Each>
              </>
            )}
          </Each>
          <If when={list() && !list()!.length}><Text style={{ padding: 10, fontSize: 12, lineHeight: 18, color: page().sub }}>{find() ? say("没有找到", "Nothing found") : say("会议记录会显示在这里", "Your meeting notes appear here")}</Text></If>
        </>
      }
    >
      <Each of={[open()]} key={(id) => id}>{(id) => <If when={id()} else={<Begin />}><One id={id()} gone={() => open.set("")} /></If>}</Each>
    </Desk>
  );
}

const INVITE = () => say("我想把这次会议转成文字，方便会后整理。文字只保存在我的电脑上，不保留录音。可以吗？", "I’d like to turn this meeting into text so I can write it up afterwards. The text stays on my computer and no audio is kept. Is that OK with everyone?");
function Begin() {
  const mics = resource(audio.mics);
  const apps = resource(audio.apps);
  const set = (next: Partial<ReturnType<typeof options>>) => void perform(() => options.set({ ...options(), ...next }));
  const words = signal<string | null>(null);
  const keepWords = () => { const typed = words(); if (typed !== null && typed !== options().words) set({ words: typed }); };
  cleanup(keepWords);
  /** 上次选的应用现在没开着也列出来，不悄悄换掉。 */
  const listed = (all: { id: string; name: string }[] | undefined, id: string) => [...(all ?? []), ...(!id || id === "none" || all?.some((a) => a.id === id) ? [] : [{ id, name: id }])].map((a) => ({ value: a.id, title: a.name }));
  const go = () => { keepWords(); return start(); };
  return (
    <>
      <DeskBar title={say("会议记录", "Meeting notes")} />
      <Scroll style={{ flex: 1 }}>
        <View style={{ alignItems: "center", paddingHorizontal: 28, paddingTop: 20, paddingBottom: 36 }}>
          <View style={{ width: "100%", maxWidth: 520, gap: 24 }}>
            <View style={{ gap: 8 }}>
              <Text role="header" style={{ fontSize: 26, fontWeight: 700, color: page().text }}>{say("把会议转成文字", "Turn the meeting into text")}</Text>
              <Text style={{ fontSize: 14, lineHeight: 21, color: page().sub }}>{say("麦克风里是你，电脑里的声音是对方。听写在这台 Mac 上完成，不上传，也不保留录音。", "Your microphone is you, and the computer’s audio is everyone else. It’s all transcribed on this Mac. Nothing is uploaded and no audio is kept.")}</Text>
            </View>
            <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 28, rowGap: 16 }}>
              <SpeechLanguage value={options().language || say("zh-CN", "en-US")} onChange={(language) => set({ language })} />
              <Field label={say("对方的声音", "Everyone else")}>
                <Choices label={say("对方的声音", "Everyone else")} value={options().app} options={[{ value: "", title: say("电脑里的所有声音", "All computer audio") }, ...listed(apps(), options().app), { value: "none", title: say("不记录", "Off") }]} onChange={(app) => set({ app })} />
              </Field>
              <Field label={say("我的声音", "Me")} note={say("在会议软件里静音后，这里仍会记录你的声音。不想记录时请按“暂停”。", "Muting yourself in the meeting app doesn’t mute you here. Press Pause instead.")}>
                <Choices label={say("我的声音", "Me")} value={options().mic} options={[{ value: "", title: say("系统当前的麦克风", "Current system microphone") }, ...listed(mics(), options().mic), { value: "none", title: say("不记录", "Off") }]} onChange={(mic) => set({ mic })} />
              </Field>
            </View>
            <TextField label={say("可能提到的名字和术语", "Names and terms that may come up")} note={say("选填，可提高识别准确度，用逗号分隔", "Optional. Improves accuracy. Separate with commas")} value={words() ?? options().words} onChange={words.set} />
            <Field label={say("经常听错的词。添加一次，以后每次都会自动更正。", "Words that are often misheard. Add them once and they’re corrected every time.")}><FixTable fixes={fixes()} onChange={(next) => perform(() => fixes.set(next))} /></Field>
            <View style={{ padding: 16, gap: 12, borderRadius: 14, backgroundColor: fade(accent(), 0.1) }}>
              <Text style={{ fontSize: 13, lineHeight: 20, color: page().text }}>{say("请先告知在场的人，征得同意后再开始。在某些地区，未经同意进行记录是违法的。", "Tell everyone first and start once they agree. In some places, recording without consent is illegal.")}</Text>
              <View style={{ flexDirection: "row" }}><Act symbol="doc.on.doc" title={say("复制征求同意的消息", "Copy a consent message")} onPress={() => perform(() => copyText(INVITE()))} /></View>
              <Toggle label={say("我会先征得所有人同意", "I’ll get everyone’s consent first")} value={options().agreed} onChange={(agreed) => set({ agreed })} />
            </View>
            <If when={!model.now()} else={<Download cancel of={model} note={say("下载完成后会自动开始记录。关闭窗口会停止下载。", "Notes start when the download finishes. Closing the window stops the download.")} />}>
              <View style={{ flexDirection: "row" }}><Act strong symbol="record.circle" title={say("开始记录", "Start")} disabled={!options().agreed} onPress={() => perform(go)} /></View>
            </If>
          </View>
        </View>
      </Scroll>
    </>
  );
}

function One(props: { id: string; gone: () => void }) {
  const got = resource(() => changed(), () => read(props.id));
  const now = () => (live()?.id === props.id ? live() : null);
  // 没开成、或者什么都没听到，就没有留下，回开始页
  effect(() => { if (got() === null) untracked(props.gone); });
  const can = resource(() => tools.can(["atlas.chat/chat"]));
  const naming = signal<string | null>(null);
  const saveName = () => {
    const title = naming()?.trim();
    naming.set(null);
    if (title) void perform(() => change(props.id, { title }));
  };
  const all = () => turns(got()?.lines ?? []);
  const parts = () => (["them", "me"] as Who[]).flatMap((who) => { const text = now()?.parts[who]; return text ? [{ who, text }] : []; });
  let scroll: ScrollRef | undefined;
  /** 往上翻着看的时候不拽回最下面。 */
  let atEnd = true;
  effect(() => {
    if (!now()) return;
    all().length; parts().length;
    setTimeout(() => atEnd && scroll?.scrollToEnd({ animated: false }), 30);
  });
  /** 笔记没存的先存，再拿最新的。 */
  let flush = async () => {};
  const whole = async () => { await flush(); return (await read(props.id))!; };
  const summary = async () => { const { meeting, lines } = await whole(); await tools.open("atlas.chat/chat", { text: question(meeting, lines) }); };
  const save = async () => { const { meeting, lines } = await whole(); if (await files.save(`${meeting.title.replace(/[/:]/g, "-")}.md`, markdown(meeting, lines))) toast(say("已保存", "Saved")); };
  const copy = async () => { const { meeting, lines } = await whole(); await clipboard.write({ text: markdown(meeting, lines) }); toast(say("已复制", "Copied")); };
  /** 点两下才删。 */
  const sure = signal(false);
  const remove = async () => {
    if (!sure()) { sure.set(true); setTimeout(() => sure.set(false), 3000); return; }
    await drop(props.id);
    props.gone();
  };
  return (
    <If when={got()} >
      {(one) => (
        <>
          <DeskBar title={say("会议记录", "Meeting notes")} note={now() ? "" : `${dayText(one().meeting.began)}  ${lengthOf(one().meeting)}`}>
            <If when={!now()}>
              <If when={can()?.length && one().lines.length}><Act symbol="wand.and.stars" title={say("用 AI 整理纪要", "Write minutes with AI")} onPress={() => perform(summary)} /></If>
              <Act bare symbol="doc.on.doc" title={say("复制全部文字", "Copy all text")} onPress={() => perform(copy)} />
              <Act bare symbol="square.and.arrow.down" title={say("保存为文件…", "Save as file…")} onPress={() => perform(save)} />
              <Act bare={!sure()} symbol="trash" title={sure() ? say("再次点击以删除", "Click again to delete") : say("删除", "Delete")} onPress={() => perform(remove)} />
            </If>
          </DeskBar>
          <View style={{ flex: 1, flexDirection: "row" }}>
            <View style={{ flex: 1 }}>
              <Scroll ref={(node: ScrollRef) => (scroll = node)} onScroll={({ offset, contentSize, size }) => (atEnd = contentSize.height - offset.y - size.height < 80)} style={{ flex: 1 }}>
                <View style={{ paddingHorizontal: 22, paddingBottom: 28, gap: 18 }}>
                  <Input
                    autoCorrect={false}
                    accessibilityLabel={say("会议名称", "Meeting name")}
                    value={naming() ?? one().meeting.title}
                    onChange={({ value }) => naming.set(value)}
                    onBlur={saveName}
                    onSubmit={saveName}
                    style={{ height: 38, fontSize: 24, fontWeight: 700, color: page().text }}
                  />
                  <Each of={all()} key={(t) => t.id}>{(turn) => <Row who={turn().who} time={clock((turn().at - one().meeting.began) / 1000)} text={turn().text} />}</Each>
                  <Each of={parts()} key={(p) => p.who}>{(part) => <Row who={part().who} time="" text={part().text} faint />}</Each>
                  <If when={!all().length && !parts().length}>
                    <Text style={{ fontSize: 14, lineHeight: 21, color: page().sub }}>
                      {!now() ? say("这次会议没有检测到语音", "No speech was detected in this meeting") : now()!.loading !== null ? say(`首次使用这种语言，正在下载 ${Math.round(now()!.loading! * 100)}%`, `First time using this language. Downloading, ${Math.round(now()!.loading! * 100)}%`) : now()!.on ? say("正在聆听，有人说话时会显示文字", "Listening. Words appear when someone speaks.") : say("正在准备", "Getting ready")}
                    </Text>
                  </If>
                </View>
              </Scroll>
              <If when={now()}>{() => <Console />}</If>
            </View>
            <Notes id={props.id} first={one().meeting.notes} handle={(f) => (flush = f)} />
          </View>
        </>
      )}
    </If>
  );
}
function Row(props: { who: Who; time: string; text: string; faint?: boolean }) {
  return (
    <View style={{ flexDirection: "row", gap: 16, opacity: props.faint ? 0.6 : 1 }}>
      <View style={{ width: 52, paddingTop: 1 }}>
        <Text style={{ fontSize: 13, lineHeight: 20, fontWeight: 600, color: props.who === "me" ? accent() : page().text }}>{whoName(props.who)}</Text>
        <Text style={{ fontSize: 11, lineHeight: 16, fontVariant: ["tabular-nums"], color: page().sub }}>{props.time}</Text>
      </View>
      <Text style={{ flex: 1, userSelect: "text", fontSize: 14, lineHeight: 22, color: page().text }}>{props.text}</Text>
    </View>
  );
}
/** 正在记的时候一直在下面：记了多久、两边有没有声音、暂停和结束。 */
function Console() {
  const now = ticking();
  const sides = () => (["them", "me"] as Who[]).filter((who) => options()[who === "me" ? "mic" : "app"] !== "none");
  const bars = (who: Who) => [-48, -36, -26, -18, -10].map((edge) => (live()?.levels[who] ?? -60) > edge);
  return (
    <View style={{ paddingHorizontal: 22, paddingBottom: 18 }}>
      <View style={{ minHeight: 52, paddingHorizontal: 16, gap: 16, borderRadius: 26, flexDirection: "row", alignItems: "center", backgroundColor: page().water, boxShadow: "0 4px 22px rgba(0, 0, 0, 0.10)" }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: live()?.paused ? page().sub : "#E5484D" }} />
          <Text accessibilityLiveRegion="none" style={{ minWidth: 44, fontSize: 15, fontWeight: 600, fontVariant: ["tabular-nums"], color: page().text }}>{live()?.paused ? say("已暂停", "Paused") : clock((now() - (live()?.began ?? now())) / 1000)}</Text>
        </View>
        <Each of={sides()} key={(who) => who}>
          {(who) => (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Text style={{ fontSize: 12, color: page().sub }}>{whoName(who())}</Text>
              <Each of={bars(who())}>{(on, n) => <View style={{ width: 3, height: 6 + n() * 2, borderRadius: 2, backgroundColor: on() ? accent() : page().shore }} />}</Each>
            </View>
          )}
        </Each>
        <View style={{ flex: 1 }} />
        <If when={live()?.on}><Act title={live()?.paused ? say("继续", "Resume") : say("暂停", "Pause")} symbol={live()?.paused ? "play.fill" : "pause.fill"} disabled={live()?.stopping} onPress={() => perform(pause)} /></If>
        <Act strong title={live()?.stopping ? say("正在结束", "Finishing") : say("结束", "End")} symbol="stop.fill" disabled={live()?.stopping} onPress={() => perform(stop)} />
      </View>
    </View>
  );
}
function Notes(props: { id: string; first: string; handle: (flush: () => Promise<void>) => void }) {
  const text = signal(untracked(() => props.first));
  let timer: ReturnType<typeof setTimeout> | undefined;
  let dirty = false;
  const store = async () => {
    clearTimeout(timer);
    if (!dirty) return;
    dirty = false;
    await change(props.id, { notes: text() }).catch((error: Error) => { dirty = true; toast(say(`未能保存笔记：${error.message}`, `Couldn’t save the notes: ${error.message}`), true); });
  };
  props.handle(store);
  cleanup(() => void store());
  return (
    <View style={{ width: 288, paddingRight: 16, paddingBottom: 18 }}>
      <View style={{ flex: 1, padding: 16, gap: 8, borderRadius: 16, backgroundColor: page().water }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
          <Symbol name="pencil.line" size={13} color={accent()} />
          <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{say("我的笔记", "My notes")}</Text>
        </View>
        <Input
          multiline
          accessibilityLabel={say("我的笔记", "My notes")}
          placeholder={say("随时写下笔记，会和会议文字保存在一起", "Write notes as you listen. They’re saved with the transcript.")}
          value={text()}
          onChange={({ value }) => { text.set(value); dirty = true; clearTimeout(timer); timer = setTimeout(() => void store(), 400); }}
          style={{ flex: 1, fontSize: 14, lineHeight: 22, color: page().text, placeholderColor: page().sub }}
        />
      </View>
    </View>
  );
}
