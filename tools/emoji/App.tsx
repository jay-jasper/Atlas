import { clipboard, colors, db, Grid, insert, look, say, searchText, setting, system, toast, tool } from "atlas-sdk";
import { computed, signal, Text } from "nsh";
import { saved } from "../shared/saved";
import { askedFaces, faces } from "./faces";
import { type Emoji, search, withTone } from "./find";
import { TABLE } from "./table";

const RECENT = 24;
type Used = Record<string, { count: number; at: number }>;
/** 两样各记各的，最近用过不会互相挤掉。 */
const used = { emoji: saved<Used>("used", {}), face: saved<Used>("faces", {}) };
const emoji = signal<Emoji[] | null>(null);
const drawn = signal<Emoji[]>([]);

/** 中文名字的拼音，晚一点到也没关系。 */
async function spell(list: Emoji[]): Promise<Emoji[]> {
  const rows = await db.query<{ value: string; p: string }>("SELECT value, pinyin(value) AS p FROM json_each(?)", [JSON.stringify([...new Set(list.map((e) => e.zh))])]);
  const known = new Map(rows.map((row) => [row.value, row.p]));
  return list.map((e) => ({ ...e, pinyin: known.get(e.zh) ?? "" }));
}
/** 这个系统画得出来的最新一版；再新的只会是个方框。 */
async function drawable(): Promise<number> {
  const { os, version } = await system.about();
  if (os !== "macos") return 15.1;
  return Number(version.split(".")[0]) >= 26 ? 17 : version.localeCompare("15.4", undefined, { numeric: true }) >= 0 ? 16 : 15.1;
}
async function loadEmoji(): Promise<void> {
  if (emoji()) return;
  const newest = await drawable();
  const list = TABLE.flatMap(([zh, en, all]) => all.filter(([, , , , , since = 0]) => since <= newest).map(([text, name, english, words, tones]) => ({ text, zh: name, en: english.toLowerCase(), words, tones: tones === 1, group: say(zh, en), pinyin: "" })));
  emoji.set(list);
  emoji.set(await spell(list));
}
async function loadFaces(): Promise<void> {
  drawn.set(faces(look().chinese));
  drawn.set(await spell(drawn()));
}

function Pick(props: { faces?: boolean }) {
  if (!props.faces) void loadEmoji();
  void loadFaces();
  /** 在表情里打了“颜文字”，就换成颜文字，后面的字接着找。 */
  const face = () => props.faces === true || askedFaces(searchText()) !== null;
  const query = () => askedFaces(searchText()) ?? searchText();
  const mine = () => (face() ? used.face : used.emoji);
  const all = () => (face() ? drawn() : emoji());
  const shown = computed(() => {
    const list = all() ?? [];
    const counts = mine()();
    if (query().trim()) return search(list, query(), Object.fromEntries(Object.entries(counts).map(([text, use]) => [text, use.count]))).slice(0, 200).map((e) => ({ ...e, group: "", key: e.text }));
    const recent = Object.entries(counts).sort(([, a], [, b]) => b.at - a.at).slice(0, face() ? 6 : RECENT).flatMap(([text]) => list.find((e) => e.text === text) ?? []);
    return [...recent.map((e) => ({ ...e, group: say("最近使用", "Recently used"), key: `r ${e.text}` })), ...list.map((e) => ({ ...e, key: e.text }))];
  });
  const text = (e: Emoji) => (e.tones ? withTone(e.text, setting<string>("tone") ?? "") : e.text);
  const mark = (e: Emoji) => mine().set({ ...mine()(), [e.text]: { count: (mine()()[e.text]?.count ?? 0) + 1, at: Date.now() } });
  return (
    <Grid
      items={shown()}
      columns={face() ? 3 : 12}
      cell={52}
      loading={all() === null}
      id={(e) => e.key}
      title={(e) => say(e.zh, e.en)}
      group={(e) => e.group}
      selectFirst={query().trim() !== ""}
      placeholder={props.faces ? say("搜索颜文字：开心、掀桌、shrug", "Search kaomoji: happy, table flip, shrug") : say("搜索表情：开心、猫、fire", "Search emoji: happy, cat, fire")}
      empty={face() ? say("未找到颜文字", "No kaomoji found") : say("未找到表情", "No emoji found")}
      render={(e) => face()
        ? <Text style={{ fontSize: e.text.length > 20 ? 12 : 16, lineHeight: 24, numberOfLines: 1, color: colors().text }}>{e.text}</Text>
        : <Text style={{ fontSize: 28, lineHeight: 36 }}>{text(e)}</Text>}
      actions={(e) => [
        { title: say(`插入“${e.zh}”`, `Insert “${e.en}”`), run: async () => (void mark(e), void (await insert({ text: text(e), restore: true }))) },
        { title: say("复制", "Copy"), shortcut: "shift+enter", run: async () => (void mark(e), await clipboard.write({ text: text(e) }), toast(say("已复制", "Copied"))) },
      ]}
    />
  );
}
tool({ pick: { view: () => <Pick /> }, kaomoji: { view: () => <Pick faces /> } });
