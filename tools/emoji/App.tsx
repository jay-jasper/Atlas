import { db, Grid, insert, program, say, searchText, setting, toast, tool, clipboard } from "atlas-sdk";
import { computed, signal, Text } from "nsh";
import { saved } from "../shared/saved";
import { type Emoji, search, withTone } from "./find";

const RECENT = 24;
const used = saved<Record<string, { count: number; at: number }>>("used", {});
const all = signal<Emoji[] | null>(null);

async function load(): Promise<void> {
  if (all()) return;
  const groups = await program.json<{ name: string; all: [string, string, string, string, boolean][] }[]>("emoji", ["all"], { seconds: 20 });
  const list = groups.flatMap((group) => group.all.map(([text, zh, en, words, tones]) => ({ text, zh, en: en.toLowerCase(), words, tones, group: group.name, pinyin: "" })));
  all.set(list);
  // 拼音晚一点到也没关系
  const rows = await db.query<{ value: string; p: string }>("SELECT value, pinyin(value) AS p FROM json_each(?)", [JSON.stringify([...new Set(list.map((e) => e.zh))])]);
  const known = new Map(rows.map((row) => [row.value, row.p]));
  all.set(list.map((e) => ({ ...e, pinyin: known.get(e.zh) ?? "" })));
}

function Pick() {
  void load();
  const shown = computed(() => {
    const list = all() ?? [];
    const counts = used();
    if (searchText().trim()) return search(list, searchText(), Object.fromEntries(Object.entries(counts).map(([text, use]) => [text, use.count]))).slice(0, 200).map((e) => ({ ...e, group: "", key: e.text }));
    const recent = Object.entries(counts).sort(([, a], [, b]) => b.at - a.at).slice(0, RECENT).flatMap(([text]) => list.find((e) => e.text === text) ?? []);
    return [...recent.map((e) => ({ ...e, group: say("最近用过", "Recently used"), key: `r ${e.text}` })), ...list.map((e) => ({ ...e, key: e.text }))];
  });
  const text = (e: Emoji) => (e.tones ? withTone(e.text, setting<string>("tone") ?? "") : e.text);
  const mark = (e: Emoji) => used.set({ ...used(), [e.text]: { count: (used()[e.text]?.count ?? 0) + 1, at: Date.now() } });
  return (
    <Grid
      items={shown()}
      columns={12}
      cell={52}
      loading={all() === null}
      id={(e) => e.key}
      title={(e) => say(e.zh, e.en)}
      group={(e) => e.group}
      selectFirst={searchText().trim() !== ""}
      placeholder={say("找表情：开心、猫、fire", "Find emoji: happy, cat, fire")}
      empty={say("没有找到这个表情", "No emoji found")}
      render={(e) => <Text style={{ fontSize: 28, lineHeight: 36 }}>{text(e)}</Text>}
      actions={(e) => [
        { title: say(`插入“${e.zh}”`, `Insert ${e.en}`), run: async () => (void mark(e), void (await insert({ text: text(e), restore: true }))) },
        { title: say("复制", "Copy"), shortcut: "shift+enter", run: async () => (void mark(e), await clipboard.write({ text: text(e) }), toast(say("已复制", "Copied"))) },
      ]}
    />
  );
}
tool({ pick: { view: () => <Pick /> } });
