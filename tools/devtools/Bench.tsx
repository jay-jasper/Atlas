// 工作台。一页看：贴什么进来，时间、解开、哈希、编码一次全摆出来，不用先挑工具。一页生成：编号和占位文本。
import { accent, Act, copyText, Desk, DeskBar, fade, files, page, perform, type Result, say, Segments, Sheet, Symbol, working } from "atlas-sdk";
import { type InputRef, keymap, platform, resource, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { nameOf, pathOf, run } from "../shared/files";
import { times } from "./clock";
import { encoded, opened } from "./guess";
import { KINDS } from "./ids";
import { exactly, type Kind, paragraphs } from "./lorem";
import { expected, hashes, NAMES } from "./md5";

// 窗口关了再开，刚才的还在
const at = signal<"look" | "make">("look");
const text = signal("");
/** 在看哪个文件；空的就是看左边的文字。 */
const file = signal("");
const wanted = signal("");
const fileHashes = signal<{ name: string; value: string }[]>([]);
const MONO = platform.os === "macos" ? "Menlo" : "Consolas";
let round = 0;
const read = (path: string) =>
  perform(async () => {
    const mine = ++round;
    file.set(path);
    fileHashes.set([]);
    const job = run("devtools", { files: [path] }, { step: () => {} });
    const [made] = await working(say(`正在算 ${nameOf(path)}`, `Hashing ${nameOf(path)}`), job.done, job.stop);
    if (mine !== round) return;
    if (made!.failed) { file.set(""); throw new Error(made!.failed); }
    fileHashes.set(made!.note!.split(" ").map((value, i) => ({ name: NAMES[i]!, value })));
  });

/** 从命令进来带着的东西。 */
export function arrive(input: { id?: string; text?: string; files?: string[] }): void {
  if (input.id === "make") at.set("make");
  else if (input.id || input.text || input.files) at.set("look");
  if (input.text) { file.set(""); text.set(input.text); }
  if (input.files?.[0]) void read(input.files[0]);
}

export function Bench() {
  return (
    <Desk>
      <DeskBar clear title={say("开发小工具", "Dev tools")}>
        <Segments label={say("做什么", "What to do")} value={at()} options={[{ value: "look", title: say("看看是什么", "Inspect") }, { value: "make", title: say("生成", "Generate") }]} onChange={(v) => at.set(v)} />
      </DeskBar>
      <If when={at() === "look"} else={<Generate />}><Inspect /></If>
    </Desk>
  );
}

function Inspect() {
  let box: InputRef | undefined;
  const bytes = () => new TextEncoder().encode(text()).length;
  const own = resource(() => (file() || !text() ? null : text()), (now) => hashes(new TextEncoder().encode(now)));
  const sums = () => (file() ? fileHashes() : text() ? own() ?? [] : []);
  const match = () => sums().find((row) => row.value === expected(wanted()));
  const verdict = () => (!wanted().trim() || !sums().length ? "" : !expected(wanted()) ? say("里面没有哈希", "No hash in there") : match() ? say(`一致，是 ${match()!.name}`, `It matches: ${match()!.name}`) : say("不一致", "It doesn’t match"));
  const groups = () => (file() ? [] : !text().trim() ? [{ title: say("现在", "Now"), symbol: "clock", rows: times("", true) }] : [
    { title: say("时间", "Time"), symbol: "clock", rows: times(text(), true) },
    { title: say("解开以后", "Decoded"), symbol: "lock.open", rows: opened(text()) },
  ]).filter((group) => group.rows.length);
  keymap.bind("mod+n", () => { file.set(""); text.set(""); wanted.set(""); box?.focus(); }, { when: "always", scope: "window" });
  return (
    <View style={{ flex: 1, paddingHorizontal: 18, paddingBottom: 18, gap: 16, flexDirection: "row" }} onFileDrop={({ uris }) => { if (uris[0]) void read(pathOf(uris[0])); }}>
      <View style={{ width: "38%", gap: 12 }}>
        <Sheet style={{ flex: 1 }}>
          <If when={!file()} else={
            <View style={{ flex: 1, padding: 24, gap: 8, alignItems: "center", justifyContent: "center" }}>
              <Symbol name="doc" size={34} color={accent()} />
              <Text style={{ fontSize: 14, fontWeight: 600, textAlign: "center", numberOfLines: 3, color: page().text }}>{nameOf(file())}</Text>
              <Text style={{ fontSize: 12, color: page().sub }}>{sums().length ? say("哈希算好了，在右边", "Its hashes are on the right") : say("正在算", "Hashing")}</Text>
            </View>
          }>
            <Input
              testID="text" ref={(node) => (box = node)} multiline autoFocus autoCorrect={false} autoCapitalize="none"
              accessibilityLabel={say("要看的内容", "What to inspect")}
              placeholder={say("贴点什么进来\n\n时间戳、时区、cron\nBase64、网址、JWT、Unicode\n任何要算哈希的文字", "Paste something\n\nTimestamps, time zones, cron\nBase64, URLs, JWT, Unicode\nAny text to hash")}
              value={text()} onChange={({ value }) => text.set(value)}
              style={{ flex: 1, paddingHorizontal: 18, paddingVertical: 16, fontSize: 13, lineHeight: 21, fontFamily: MONO, color: page().text, placeholderColor: page().sub }}
            />
          </If>
          <View style={{ height: 46, paddingHorizontal: 12, gap: 8, flexDirection: "row", alignItems: "center" }}>
            <Act symbol="doc.badge.plus" title={say("选文件", "Choose file")} onPress={() => files.pick().then(([path]) => (path ? read(path) : undefined))} />
            <If when={file() || text()}><Act title={file() ? say("回到文字", "Back to text") : say("清掉", "Clear")} onPress={() => { round++; if (file()) file.set(""); else text.set(""); }} /></If>
            <Text style={{ flex: 1, textAlign: "right", numberOfLines: 1, fontSize: 12, fontVariant: ["tabular-nums"], color: page().sub }}>{file() ? "" : text() ? say(`${[...text()].length} 字，${bytes()} 字节`, `${[...text()].length} chars, ${bytes()} bytes`) : say("也能拖文件进来", "Or drop a file")}</Text>
          </View>
        </Sheet>
      </View>
      <Scroll style={{ flex: 1 }}>
        <View style={{ paddingBottom: 8, gap: 16 }}>
          <Each of={groups()} key={(group) => group.title}>{(group) => <Group title={group().title} symbol={group().symbol} rows={group().rows} />}</Each>
          <If when={sums().length}>
            <View style={{ gap: 8 }}>
              <Title symbol="number" title={say("哈希", "Hashes")}>
                <Text testID="says" accessibilityLiveRegion="polite" style={{ fontSize: 12, fontWeight: 600, color: match() ? accent() : page().text }}>{verdict()}</Text>
                <Input accessibilityLabel={say("期望的哈希", "Expected hash")} placeholder={say("粘贴期望值，直接对比", "Paste the expected value")} autoCorrect={false} autoCapitalize="none" value={wanted()} onChange={({ value }) => wanted.set(value)} style={{ width: 200, height: 26, paddingHorizontal: 11, borderRadius: 13, fontSize: 12, color: page().text, placeholderColor: page().sub, backgroundColor: page().selected }} />
              </Title>
              <Lines rows={sums().map((row) => ({ title: row.value, note: row.name }))} marked={match()?.name} />
            </View>
          </If>
          <If when={!file() && text().trim()}><Group title={say("编码成", "Encoded")} symbol="chevron.left.forwardslash.chevron.right" rows={encoded(text())} /></If>
        </View>
      </Scroll>
    </View>
  );
}
function Title(props: { symbol: string; title: string; children?: unknown }) {
  return (
    <View style={{ minHeight: 26, paddingHorizontal: 4, gap: 8, flexDirection: "row", alignItems: "center" }}>
      <Symbol name={props.symbol} size={12} color={accent()} />
      <Text role="header" style={{ flex: 1, fontSize: 13, fontWeight: 600, color: page().text }}>{props.title}</Text>
      {props.children as never}
    </View>
  );
}
const Group = (props: { title: string; symbol: string; rows: Result[] }) => <View style={{ gap: 8 }}><Title symbol={props.symbol} title={props.title} /><Lines rows={props.rows} /></View>;
/** 一行一个答案，点了就复制。 */
function Lines(props: { rows: Result[]; marked?: string }) {
  return (
    <Sheet style={{ paddingVertical: 4 }}>
      <Each of={props.rows} key="index">
        {(row) => {
          const on = () => props.marked !== undefined && props.marked === row().note;
          return (
            <View role="button" accessibilityLabel={say(`复制 ${row().note ?? ""}`, `Copy ${row().note ?? ""}`)} onPress={() => void perform(() => copyText(row().copy ?? row().title))} hoverStyle={{ backgroundColor: page().selected }} style={{ paddingHorizontal: 16, paddingVertical: 8, gap: 14, flexDirection: "row", backgroundColor: on() ? fade(accent(), 0.16) : "transparent" }}>
              <Text style={{ width: 128, fontSize: 12, lineHeight: 19, numberOfLines: 2, color: page().sub }}>{row().note ?? ""}</Text>
              <Text style={{ flex: 1, fontSize: 12, lineHeight: 19, numberOfLines: 4, fontFamily: MONO, color: page().text }}>{row().title.slice(0, 1500)}</Text>
              <View style={{ height: 19, justifyContent: "center" }}><Symbol name={on() ? "checkmark" : "doc.on.doc"} size={11} color={on() ? accent() : page().sub} /></View>
            </View>
          );
        }}
      </Each>
    </Sheet>
  );
}

// MARK: 生成
const TEXTS: { id: Kind; name: string; note: string }[] = [{ id: "zh", name: say("中文假文", "Chinese filler"), note: say("排版用", "For layouts") }, { id: "en", name: say("英文假文", "English filler"), note: say("排版用", "For layouts") }, { id: "latin", name: "Lorem ipsum", note: say("拉丁文", "Latin") }];
const kind = signal("v4");
const count = signal("10");
const unit = signal<"words" | "paragraphs">("paragraphs");
const upper = signal(false);
const seed = signal(1);
function Generate() {
  const filler = () => TEXTS.find((one) => one.id === kind());
  const most = () => (!filler() ? 1000 : unit() === "words" ? 20_000 : 50);
  const many = () => Math.min(most(), Math.max(1, Math.floor(Number(count())) || 1));
  const made = () => {
    const one = filler();
    const from = seed();
    if (one) return unit() === "words" ? exactly(one.id, many(), from) : paragraphs(one.id, many(), from);
    const all = Array.from({ length: many() }, KINDS.find((k) => k.id === kind())!.make).join("\n");
    return upper() ? all.toUpperCase() : all;
  };
  const shown = resource(() => ({ now: [kind(), many(), unit(), upper(), seed()] }), async () => made());
  const pick = (id: string) => { if (Boolean(filler()) !== TEXTS.some((one) => one.id === id)) count.set(TEXTS.some((one) => one.id === id) ? "3" : "10"); kind.set(id); };
  const again = () => seed.update((n) => n + 1);
  const copy = () => void perform(() => copyText(shown() ?? ""));
  const here = { when: "always", scope: "window" } as const;
  keymap.bind("mod+r", again, here);
  keymap.bind("mod+enter", copy, here);
  const choice = (id: string, name: string, note: string) => (
    <View role="radio" accessibilityLabel={name} accessibilityState={{ checked: kind() === id }} onPress={() => pick(id)} hoverStyle={kind() === id ? undefined : { backgroundColor: page().selected }} style={{ minHeight: 44, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 10, justifyContent: "center", backgroundColor: kind() === id ? fade(accent(), 0.18) : "transparent" }}>
      <Text style={{ fontSize: 13, fontWeight: kind() === id ? 600 : 400, color: page().text }}>{name}</Text>
      <Text style={{ fontSize: 12, color: page().sub }}>{note}</Text>
    </View>
  );
  return (
    <View style={{ flex: 1, paddingHorizontal: 18, paddingBottom: 18, gap: 16, flexDirection: "row" }}>
      <Scroll style={{ width: 210, flexGrow: 0 }}>
        <View role="radiogroup" accessibilityLabel={say("生成什么", "What to generate")} style={{ gap: 2 }}>
          {KINDS.map((one) => choice(one.id, one.name, say(one.zh, one.en)))}
          <View style={{ height: 1, marginVertical: 8, marginHorizontal: 12, backgroundColor: page().shore }} />
          {TEXTS.map((one) => choice(one.id, one.name, one.note))}
        </View>
      </Scroll>
      <Sheet style={{ flex: 1 }}>
        <View style={{ height: 52, paddingHorizontal: 14, gap: 9, flexDirection: "row", alignItems: "center" }}>
          <Input testID="count" accessibilityLabel={say("要多少", "How many")} value={count()} onChange={({ value }) => count.set(value.replace(/\D/g, ""))} style={{ width: 66, height: 28, paddingHorizontal: 10, borderRadius: 14, fontSize: 13, textAlign: "center", fontVariant: ["tabular-nums"], color: page().text, backgroundColor: page().selected }} />
          <If when={filler()} else={<Text style={{ fontSize: 13, color: page().text }}>{say("个", many() === 1 ? "ID" : "IDs")}</Text>}>
            <Segments label={say("按什么算", "Counted in")} value={unit()} options={[{ value: "paragraphs", title: say("段", "Paragraphs") }, { value: "words", title: kind() === "zh" ? say("字", "Characters") : say("词", "Words") }]} onChange={(v) => { unit.set(v); count.set(v === "words" ? "200" : "3"); }} />
          </If>
          <If when={!filler()}><Act title={say("大写", "Uppercase")} on={upper()} onPress={() => upper.set(!upper())} /></If>
          <View style={{ flex: 1 }} />
          <Act symbol="arrow.clockwise" title={say("换一批", "Make new ones")} onPress={again} />
          <Act strong symbol="doc.on.doc" title={say("复制", "Copy")} onPress={copy} />
        </View>
        <Scroll style={{ flex: 1 }}><Text testID="made" style={{ paddingHorizontal: 18, paddingBottom: 18, userSelect: "text", fontSize: 13, lineHeight: filler() ? 24 : 21, fontFamily: filler() ? undefined : MONO, color: page().text }}>{(shown() ?? "").slice(0, 20_000)}</Text></Scroll>
      </Sheet>
    </View>
  );
}
