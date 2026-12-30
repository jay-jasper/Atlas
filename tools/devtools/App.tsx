import { Answers, clipboard, colors, copyText, List, openWindow, results, say, searchText, selection, toast, tool } from "atlas-sdk";
import { Scroll, signal, Text } from "nsh";
import { arrive, Bench } from "./Bench";
import { times } from "./clock";
import { isCurl } from "./curl";
import { both, guess } from "./guess";
import { KINDS } from "./ids";
import { exactly, type Kind, paragraphs } from "./lorem";

/** 搜索框里打数字就是要几个。 */
function Ids() {
  const again = signal(0);
  const count = () => Math.min(1000, Math.max(1, Number(/^\s*(\d+)\s*$/.exec(searchText())?.[1] ?? 1)));
  const rows = () => {
    again();
    return KINDS.map((kind) => ({ ...kind, value: Array.from({ length: count() }, kind.make).join("\n") }));
  };
  const copy = async (text: string) => {
    await clipboard.write({ text });
    toast(count() > 1 ? say(`已复制 ${count()} 个`, `Copied ${count()}`) : say("已复制", "Copied"));
  };
  return (
    <List
      items={rows()}
      id={(row) => row.id}
      title={(row) => (count() > 1 ? say(`${count()} 个 ${row.name}`, `${count()} × ${row.name}`) : row.value)}
      detail={(row) => `${row.name}，${say(row.zh, row.en)}`}
      selectFirst={searchText() !== ""}
      placeholder={say("要几个？打数字", "How many? Type a number")}
      empty=""
      actions={(row) => [
        { title: say("复制", "Copy"), run: () => copy(row.value) },
        { title: say("复制大写的", "Copy in uppercase"), shortcut: "shift+enter", run: () => copy(row.value.toUpperCase()) },
      ]}
      always={[{ title: say("换一批", "Make new ones"), shortcut: "mod+r", run: () => again.update((n) => n + 1) }]}
    />
  );
}

const NAMES: [Kind, string, string][] = [["zh", "中文", "Chinese"], ["en", "英文", "English"], ["latin", "拉丁文", "Latin"]];

/** 打数字是要多少字，不打就给一段和三段。 */
function Filler() {
  const seed = signal(Date.now());
  const count = () => Math.min(20_000, Number(/^\s*(\d+)/.exec(searchText())?.[1] ?? 0));
  const rows = () =>
    NAMES.flatMap(([kind, zh, en]) =>
      count()
        ? [{ id: kind, name: kind === "zh" ? say(`${zh}，${count()} 字`, `${en}, ${count()} characters`) : say(`${zh}，${count()} 个词`, `${en}, ${count()} words`), text: exactly(kind, count(), seed()) }]
        : [1, 3].map((n) => ({ id: `${kind}${n}`, name: say(`${zh}，${n} 段`, `${en}, ${n} ${n === 1 ? "paragraph" : "paragraphs"}`), text: paragraphs(kind, n, seed()) })),
    );
  return (
    <List
      items={rows()}
      id={(row) => row.id}
      title={(row) => row.name}
      detail={(row) => row.text.slice(0, 24)}
      preview={(row) => <Scroll style={{ flex: 1 }}><Text style={{ padding: 16, fontSize: 13, lineHeight: 21, color: colors().text }}>{row.text.slice(0, 4000)}</Text></Scroll>}
      selectFirst={searchText() !== ""}
      placeholder={say("要多少字？打数字", "How much? Type a number")}
      empty=""
      actions={(row) => [{ title: say("复制", "Copy"), run: () => copyText(row.text) }]}
      always={[{ title: say("换一批", "Make new ones"), shortcut: "mod+r", run: () => seed.update((n) => n + 1) }]}
    />
  );
}

results(guess);
tool({
  desk: { window: { title: () => say("开发小工具", "Dev tools"), width: 1000, height: 680, minWidth: 760, minHeight: 460, view: (input) => { arrive(input); return <Bench />; } } },
  encode: {
    view: (input) => (
      <Answers
        find={both}
        text={input.text}
        placeholder={say("打一段文字，或粘贴编码过的", "Type text, or paste something encoded")}
        hint={say("能解 Base64、网址、HTML、Unicode、十六进制和 JWT，不用先选是哪种", "Decodes Base64, URLs, HTML, Unicode, hex and JWT without choosing which")}
        empty=""
      />
    ),
  },
  time: {
    view: (input) => (
      <Answers
        find={(text) => times(text, true)}
        text={input.text}
        placeholder={say("打时间、时间戳或 cron", "Type a time, a timestamp or cron")}
        hint=""
        empty={say("没找到时间。可以写“明天下午 3 点 纽约”“1700000000”“0 9 * * 1-5”", "No time found. Try “3pm EST tomorrow”, “1700000000” or “0 9 * * 1-5”")}
      />
    ),
  },
  hash: { run: async (input) => { const given = input.text || input.files ? input : (await selection.read().catch(() => null)) ?? {}; openWindow("desk", { id: "hash", text: given.text, files: given.files }); } },
  // 选中的不是 curl 就只打开，不把别的内容塞进去
  curl: { run: async (input) => { const text = input.text ?? (await selection.read().catch(() => null))?.text; openWindow("desk", { id: "look", text: text && isCurl(text) ? text : undefined }); } },
  ids: { view: () => <Ids /> },
  lorem: { view: () => <Filler /> },
});
