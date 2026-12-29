import { colors, copyText, openCommand, program, results, say, searchText, selection, setChrome, setSearchText, tool } from "atlas-sdk";
import { effect, Scroll, signal, Text, View } from "nsh";
import { type Entry, gist, parse } from "./entry";

async function find(word: string): Promise<Entry | null> {
  const text = word.trim() ? await program.json<string | null>("dict", ["look", word], { seconds: 10 }) : null;
  return text === null ? null : parse(text);
}

function Look(props: { text?: string }) {
  const entry = signal<Entry | null | undefined>(undefined);
  if (props.text) setSearchText(props.text.trim());
  let round = 0;
  effect(() => {
    const word = searchText().trim() || props.text?.trim() || "";
    const mine = ++round;
    if (!word) return entry.set(undefined);
    // 打字停一下再查
    setTimeout(() => mine === round && void find(word).then((found) => mine === round && entry.set(found)), 120);
  });
  effect(() => {
    const now = entry();
    setChrome({
      placeholder: say("打一个词", "Type a word"),
      actions: now ? [
        { title: say("复制释义", "Copy definition"), run: () => copyText(now.lines.join("\n")) },
        { title: say("在词典里打开", "Open in Dictionary"), shortcut: "mod+enter", run: () => program.run("open-dict", [now.word]) },
      ] : [],
    });
  });
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: 24, paddingVertical: 12, gap: 8 }}>
        <If when={entry()} else={<Text style={{ fontSize: 13, color: colors().sub }}>{entry() === null ? say("系统词典里没有这个词", "Not in the macOS dictionaries") : ""}</Text>}>
          {(found) => (
            <View style={{ gap: 8 }}>
              <Text style={{ fontSize: 24, fontWeight: 600, color: colors().text }}>{found().word}</Text>
              <If when={found().sound}><Text style={{ fontSize: 13, color: colors().sub }}>{found().sound}</Text></If>
              <Each of={found().lines}>
                {(line) => <Text style={{ fontSize: 14, lineHeight: 21, paddingLeft: /^[①-⑳▸•]/.test(line()) ? 16 : 0, color: colors().text }}>{line()}</Text>}
              </Each>
            </View>
          )}
        </If>
      </View>
    </Scroll>
  );
}

results(async (text) => {
  const entry = await find(text);
  return entry ? [{ title: gist(entry), note: entry.sound || say("词典", "Dictionary"), run: () => openCommand("word", { text }) }] : [];
});
tool({
  // 从快捷键来的没有字，先去读选中的；没选、不让读，就打开空的
  look: { run: async (input) => openCommand("word", { text: input.text ?? (await selection.read().catch(() => ({ text: "" }))).text }) },
  word: { view: (input) => <Look text={input.text} /> },
});
