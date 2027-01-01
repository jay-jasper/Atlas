import { colors, copyText, Form, look, say, setChrome, TextField, Toggle, tool } from "atlas-sdk";
import { computed, effect, signal, Text, View } from "nsh";
import { find, parse, pieces, replace } from "./match";

const SHOWN = 50;

function Test(props: { text?: string }) {
  const written = signal("");
  const text = signal(props.text ?? "");
  const by = signal("");
  const options = signal({ i: false, m: false, s: false });
  const used = computed(() => parse(written(), `gu${options().i ? "i" : ""}${options().m ? "m" : ""}${options().s ? "s" : ""}`));
  const outcome = computed(() => {
    const first = find(used().source, used().flags, text());
    // 有的旧写法在 `u` 模式里不合法，去掉再试
    return first.error && !/^\//.test(written()) ? find(used().source, used().flags.replace("u", ""), text()) : first;
  });
  const flags = () => (find(used().source, used().flags, "").error ? used().flags.replace("u", "") : used().flags);
  const replaced = computed(() => (by() && !outcome().error && !outcome().slow && used().source ? replace(used().source, flags(), text(), by()) : ""));
  const says = () => {
    const { error, slow, more, matches } = outcome();
    if (error) return error.replace(/^Invalid regular expression: ?/, "");
    if (slow) return say("这种写法处理长文本时会非常慢，已停止计算。请检查是否存在嵌套的重复。", "This pattern is very slow on longer text, so it was stopped. Check for nested repeats.");
    if (!used().source || !text()) return "";
    return more ? say(`匹配项过多，只显示前 ${matches.length} 处`, `Too many matches. Showing the first ${matches.length}.`) : say(`匹配到 ${matches.length} 处`, `${matches.length} ${matches.length === 1 ? "match" : "matches"}`);
  };
  effect(() => {
    const all = outcome().matches;
    setChrome({
      search: false, title: say("测试正则表达式", "Test a regular expression"), unsaved: written() !== "", status: says(),
      actions: [
        ...(replaced() ? [{ title: say("复制替换结果", "Copy replaced text"), run: () => copyText(replaced()) }] : []),
        ...(all.length ? [{ title: say("复制全部匹配", "Copy all matches"), run: () => copyText(all.map((m) => m.text).join("\n")) }] : []),
      ],
    });
  });
  const mark = (i: number) => (look().dark ? ["#5b4a12", "#1f4d3a"] : ["#ffe58a", "#b9ecd2"])[i % 2]!;
  return (
    <Form>
      <TextField testID="pattern" label={say("正则表达式，也可以写成 /…/gi", "Regular expression. /…/gi works too")} value={written()} onChange={(v) => written.set(v)} autoFocus />
      <Toggle label={say("忽略大小写", "Ignore case")} value={options().i} onChange={(i) => options.update((all) => ({ ...all, i }))} />
      <Toggle label={say("^ 和 $ 匹配每一行", "^ and $ match every line")} value={options().m} onChange={(m) => options.update((all) => ({ ...all, m }))} />
      <Toggle label={say(". 也匹配换行符", ". also matches line breaks")} value={options().s} onChange={(s) => options.update((all) => ({ ...all, s }))} />
      <TextField testID="text" label={say("文字", "Text")} value={text()} onChange={(v) => text.set(v)} lines={5} />
      <Text testID="says" accessibilityLiveRegion="polite" style={{ fontSize: 13, color: colors().text }}>{says()}</Text>
      <If when={outcome().matches.length}>
        <Text style={{ padding: 12, borderRadius: 8, backgroundColor: colors().land, fontSize: 13, lineHeight: 20, fontFamily: "Menlo, ui-monospace", color: colors().text }}>
          <Each of={pieces(text().slice(0, 20_000), outcome().matches.filter((m) => m.to <= 20_000))}>
            {(piece) => <Text style={{ backgroundColor: piece().match === null ? "transparent" : mark(piece().match!) }}>{piece().text}</Text>}
          </Each>
        </Text>
      </If>
      <TextField testID="by" label={say("替换为。$1 是第一个分组，\\n 是换行", "Replace with. $1 is group 1, \\n a line break")} value={by()} onChange={(v) => by.set(v)} />
      <If when={replaced()}>
        <Text testID="replaced" style={{ padding: 12, borderRadius: 8, backgroundColor: colors().land, fontSize: 13, lineHeight: 20, fontFamily: "Menlo, ui-monospace", color: colors().text }}>{replaced().slice(0, 20_000)}</Text>
      </If>
      <If when={outcome().matches.some((m) => m.groups.length)}>
        <View style={{ gap: 6 }}>
          <Each of={outcome().matches.slice(0, SHOWN)}>
            {(match, i) => (
              <Text style={{ fontSize: 13, lineHeight: 19, color: colors().text }}>
                {`${i() + 1}. ${match().text}    ${match().groups.map((g) => `${g.name}: ${g.text ?? say("无", "none")}`).join("    ")}`}
              </Text>
            )}
          </Each>
        </View>
      </If>
    </Form>
  );
}

tool({ test: { view: (input) => <Test text={input.text} /> } });
