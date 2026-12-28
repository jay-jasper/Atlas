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
    if (slow) return say("这种写法遇到长文字会越来越慢，没有算完。看看是不是重复里面又套了重复", "This pattern slows down badly on longer text, so it was stopped. Look for a repeat inside a repeat");
    if (!used().source || !text()) return "";
    return more ? say(`匹配太多，只列了前 ${matches.length} 处`, `Too many matches. Showing the first ${matches.length}`) : say(`匹配到 ${matches.length} 处`, `${matches.length} matches`);
  };
  effect(() => {
    const all = outcome().matches;
    setChrome({
      search: false, title: say("测试正则", "Test a regular expression"), unsaved: written() !== "", status: says(),
      actions: [
        ...(replaced() ? [{ title: say("复制替换结果", "Copy replaced text"), run: () => copyText(replaced()) }] : []),
        ...(all.length ? [{ title: say("复制全部匹配", "Copy all matches"), run: () => copyText(all.map((m) => m.text).join("\n")) }] : []),
      ],
    });
  });
  const mark = (i: number) => (look().dark ? ["#5b4a12", "#1f4d3a"] : ["#ffe58a", "#b9ecd2"])[i % 2]!;
  return (
    <Form>
      <TextField testID="pattern" label={say("正则。也能写成 /…/gi", "Pattern. /…/gi works too")} value={written()} onChange={(v) => written.set(v)} autoFocus />
      <Toggle label={say("不分大小写", "Ignore case")} value={options().i} onChange={(i) => options.update((all) => ({ ...all, i }))} />
      <Toggle label={say("^ 和 $ 对每一行都算", "^ and $ match every line")} value={options().m} onChange={(m) => options.update((all) => ({ ...all, m }))} />
      <Toggle label={say(". 也匹配换行", ". also matches line breaks")} value={options().s} onChange={(s) => options.update((all) => ({ ...all, s }))} />
      <TextField testID="text" label={say("文字", "Text")} value={text()} onChange={(v) => text.set(v)} lines={5} />
      <Text testID="says" accessibilityLiveRegion="polite" style={{ fontSize: 13, color: colors().text }}>{says()}</Text>
      <If when={outcome().matches.length}>
        <Text style={{ padding: 12, borderRadius: 8, backgroundColor: colors().land, fontSize: 13, lineHeight: 20, fontFamily: "Menlo", color: colors().text }}>
          <Each of={pieces(text().slice(0, 20_000), outcome().matches.filter((m) => m.to <= 20_000))}>
            {(piece) => <Text style={{ backgroundColor: piece().match === null ? "transparent" : mark(piece().match!) }}>{piece().text}</Text>}
          </Each>
        </Text>
      </If>
      <TextField testID="by" label={say("换成。$1 是第一组，\\n 是换行", "Replace with. $1 is group 1, \\n a line break")} value={by()} onChange={(v) => by.set(v)} />
      <If when={replaced()}>
        <Text testID="replaced" style={{ padding: 12, borderRadius: 8, backgroundColor: colors().land, fontSize: 13, lineHeight: 20, fontFamily: "Menlo", color: colors().text }}>{replaced().slice(0, 20_000)}</Text>
      </If>
      <If when={outcome().matches.some((m) => m.groups.length)}>
        <View style={{ gap: 6 }}>
          <Each of={outcome().matches.slice(0, SHOWN)}>
            {(match, i) => (
              <Text style={{ fontSize: 13, lineHeight: 19, color: colors().text }}>
                {`${i() + 1}. ${match().text}    ${match().groups.map((g) => `${g.name}: ${g.text ?? say("没有", "none")}`).join("    ")}`}
              </Text>
            )}
          </Each>
        </View>
      </If>
    </Form>
  );
}

tool({ test: { view: (input) => <Test text={input.text} /> } });
