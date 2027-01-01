import { Button, clipboard, colors, copyText, files, Form, look, perform, say, setChrome, TextField, Toggle, tool } from "atlas-sdk";
import { computed, effect, signal, Text, View } from "nsh";
import { compareText, type Line } from "./diff";

const MOST = 3000;

function Compare(props: { text?: string }) {
  const before = signal(props.text ?? "");
  const after = signal("");
  const space = signal(false);
  const lines = computed(() => (before() && after() ? compareText(before(), after(), space()) : []));
  const changed = () => lines().filter((l) => l.kind !== "same").length;
  const says = () => {
    if (!before() || !after()) return say("请在两侧输入文字", "Enter text on both sides");
    if (!changed()) return say("内容相同", "They’re the same");
    const of = (kind: Line["kind"]) => lines().filter((l) => l.kind === kind).length;
    return say(`删除 ${of("gone")} 行，新增 ${of("new")} 行`, `${of("gone")} ${of("gone") === 1 ? "line" : "lines"} removed, ${of("new")} added`);
  };
  effect(() =>
    setChrome({
      search: false, title: say("对比两段文字", "Compare two texts"), unsaved: after() !== "", status: says(),
      actions: changed() ? [{ title: say("复制差异", "Copy differences"), run: () => copyText(lines().map((l) => `${{ same: " ", gone: "-", new: "+" }[l.kind]} ${l.text}`).join("\n")) }] : [],
    }),
  );
  const paste = async (into: { set: (text: string) => void }) => into.set((await clipboard.current()) ?? "");
  const open = async (into: { set: (text: string) => void }) => {
    const found = await files.open([]);
    if (found) into.set(found.text);
  };
  const shade = (kind: Line["kind"], strong: boolean) => {
    if (kind === "same") return "transparent";
    const [red, green] = look().dark ? (strong ? ["#8c2f39", "#2a6b46"] : ["#3d2226", "#1d3528"]) : strong ? ["#ffb3b8", "#a4e6bd"] : ["#ffeef0", "#e8f9ee"];
    return kind === "gone" ? red : green;
  };
  const Sources = (one: { into: { set: (text: string) => void } }) => (
    <View style={{ flexDirection: "row", gap: 8 }}>
      <Button title={say("使用剪贴板", "Use clipboard")} onPress={() => void paste(one.into)} />
      <Button title={say("选择文件…", "Choose file…")} onPress={() => void perform(() => open(one.into))} />
    </View>
  );
  return (
    <Form>
      <View style={{ flexDirection: "row", gap: 16 }}>
        <View style={{ flex: 1, gap: 8 }}>
          <TextField testID="before" label={say("原文本", "Before")} value={before()} onChange={(v) => before.set(v)} lines={6} autoFocus />
          <Sources into={before} />
        </View>
        <View style={{ flex: 1, gap: 8 }}>
          <TextField testID="after" label={say("新文本", "After")} value={after()} onChange={(v) => after.set(v)} lines={6} />
          <Sources into={after} />
        </View>
      </View>
      <Toggle label={say("忽略空格差异", "Ignore differences in spaces")} value={space()} onChange={(on) => space.set(on)} />
      <Text testID="says" accessibilityLiveRegion="polite" style={{ fontSize: 15, fontWeight: 600, color: colors().text }}>{says()}</Text>
      <If when={changed()}>
        <View style={{ borderRadius: 8, overflow: "hidden", backgroundColor: colors().land }}>
          <Each of={lines().slice(0, MOST)}>
            {(line) => (
              <View style={{ flexDirection: "row", paddingHorizontal: 10, paddingVertical: 2, backgroundColor: shade(line().kind, false) }}>
                <Text style={{ width: 18, fontSize: 13, lineHeight: 19, fontFamily: "Menlo, ui-monospace", color: colors().text }}>{{ same: " ", gone: "−", new: "+" }[line().kind]}</Text>
                <Text style={{ flex: 1, fontSize: 13, lineHeight: 19, fontFamily: "Menlo, ui-monospace", color: colors().text }}>
                  <Each of={line().parts ?? [{ text: line().text, changed: false }]}>
                    {(part) => <Text style={{ backgroundColor: part().changed ? shade(line().kind, true) : "transparent" }}>{part().text}</Text>}
                  </Each>
                </Text>
              </View>
            )}
          </Each>
        </View>
      </If>
      <If when={lines().length > MOST}><Text style={{ fontSize: 13, color: colors().sub }}>{say(`仅显示前 ${MOST} 行，复制时包含全部`, `Showing the first ${MOST} lines. Copying includes all of them`)}</Text></If>
    </Form>
  );
}

tool({ compare: { view: (input) => <Compare text={input.text} /> } });
