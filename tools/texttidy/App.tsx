import { colors, copyText, Editor, insert, List, openCommand, type Result, results, say, searchText, selection, tool } from "atlas-sdk";
import { resource, Scroll, Text, View } from "nsh";
import { count, tidy } from "./tidy";

const about = (text: string) => {
  const { characters, words, lines } = count(text);
  return say(`${words} 个字词，${characters} 个字符，${lines} 行`, `${words} words, ${characters} characters, ${lines} lines`);
};
const copy = (text: string) => copyText(text);

/** 有选中的：选一种，直接替换原文。 */
function Ways(props: { text: string }) {
  const all = tidy(props.text);
  const wanted = () => searchText().trim().toLowerCase();
  return (
    <List
      items={all.filter(({ way }) => `${way.zh} ${way.en} ${way.id}`.toLowerCase().includes(wanted()))}
      id={({ way }) => way.id}
      title={({ way }) => say(way.zh, way.en)}
      detail={({ out }) => out.trim().split("\n")[0]!.slice(0, 40)}
      preview={({ out }) => <Scroll style={{ flex: 1 }}><Text style={{ padding: 16, fontSize: 13, lineHeight: 20, color: colors().text }}>{out.slice(0, 5000)}</Text></Scroll>}
      selectFirst={wanted() !== ""}
      status={about(props.text)}
      placeholder={say("查找整理方式", "Find an option")}
      empty={say("没有找到整理方式", "No options found")}
      actions={({ out }) => [
        { title: say("替换选中的文字", "Replace selection"), run: () => insert({ text: out, restore: true }) },
        { title: say("复制", "Copy"), shortcut: "shift+enter", run: () => copy(out) },
      ]}
    />
  );
}

function Tidy(props: { text?: string }) {
  const text = resource(async () => props.text ?? (await selection.read().catch(() => ({ text: undefined }))).text ?? "");
  return (
    <If when={text() !== undefined} else={<View />}>
      <If when={text()} else={
        <Editor
          label={say("要整理的文字。先选中文字再打开，无需粘贴。", "Text to tidy. Select text first to skip pasting.")}
          find={(typed) => (typed ? [{ title: about(typed) }, ...tidy(typed).map(({ way, out }) => ({ title: say(way.zh, way.en), note: out.trim().split("\n")[0]!.slice(0, 40), copy: out }))] : [])}
          empty=""
        />
      }>
        {(found) => <Ways text={found()} />}
      </If>
    </If>
  );
}

results((text): Result[] => [
  { title: say("整理这段文字", "Tidy this text"), note: about(text), run: () => openCommand("tidy", { text }) },
]);
tool({ tidy: { view: (input) => <Tidy text={input.text} /> } });
