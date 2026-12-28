import { colors, copyText, List, say, searchText, tool } from "atlas-sdk";
import { Scroll, signal, Text } from "nsh";
import { exactly, type Kind, paragraphs } from "./lorem";

const MOST = 20_000;
const NAMES: [Kind, string, string][] = [["zh", "中文", "Chinese"], ["en", "英文", "English"], ["latin", "拉丁文", "Latin"]];

/** 打数字是要多少字，不打就给一段和三段。 */
function Make() {
  const seed = signal(Date.now());
  const count = () => Math.min(MOST, Number(/^\s*(\d+)/.exec(searchText())?.[1] ?? 0));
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

tool({ make: { view: () => <Make /> } });
