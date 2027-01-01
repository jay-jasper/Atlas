import { colors, copyText, openCommand, results, say, setChrome, TextField, tool } from "atlas-sdk";
import { computed, effect, signal, Text, View } from "nsh";
import { Browse } from "./Browse";
import { looksTable } from "./sheet";
import { format, Mistake } from "./tokens";
import { check, explain, isList, Tree } from "./Tree";

function Open(props: { text?: string }) {
  const text = signal(props.text ?? "");
  const search = signal("");
  /** 粘的是 CSV 就不当写错的 JSON。 */
  const table = computed(() => looksTable(text()));
  const checked = computed(() => (table() ? { rows: [], error: "" } : check(text())));
  const good = () => text().trim() !== "" && !table() && !checked().error;
  const put = (next: string) => text.set(next);
  effect(() => {
    const grid = { title: say("以表格查看", "View as table"), shortcut: "mod+t", run: () => openCommand("look", { text: text() }) };
    setChrome({
      search: false, title: say("格式化 JSON", "Format JSON"), unsaved: text() !== (props.text ?? ""),
      status: table() ? say("内容为表格", "This is a table") : good() ? say(`${checked().rows.length} 项`, `${checked().rows.length} ${checked().rows.length === 1 ? "item" : "items"}`) : checked().error || say("粘贴 JSON 或表格", "Paste JSON or a table"),
      actions: table() ? [grid] : good()
        ? [
            { title: say("复制格式化结果", "Copy formatted"), run: () => copyText(format(text(), "  ")) },
            { title: say("复制压缩结果", "Copy minified"), shortcut: "shift+enter", run: () => copyText(format(text(), "")) },
            { title: say("就地格式化", "Format in place"), shortcut: "mod+shift+f", run: () => put(format(text(), "  ")) },
            ...(isList(checked().rows) ? [grid] : []),
          ]
        : [{ title: say("打开文件…", "Open file…"), shortcut: "mod+o", run: () => openCommand("look") }],
    });
  });
  return (
    <View style={{ flex: 1, paddingTop: 8, paddingHorizontal: 20, gap: 10 }}>
      <TextField testID="text" label={say("JSON 或表格", "JSON or a table")} value={text()} onChange={put} lines={checked().rows.length ? 5 : 14} autoFocus />
      <If when={checked().error}><Text testID="error" accessibilityLiveRegion="polite" style={{ fontSize: 13, color: colors().text }}>{checked().error}</Text></If>
      <If when={checked().rows.length > 1}>
        <TextField testID="find" label={say("查找键或值", "Find a key or value")} value={search()} onChange={(v) => search.set(v)} />
        <Tree rows={checked().rows} search={search()} ink={colors()} />
      </If>
    </View>
  );
}

results((text) => {
  try {
    const small = format(text, "");
    if (small.length < 3) return [];
    return [
      { title: small.slice(0, 200), note: say("复制格式化结果", "Copy formatted"), copy: format(text, "  ") },
      { title: small.slice(0, 200), note: say("复制压缩结果", "Copy minified"), copy: small },
    ];
  } catch (error) {
    // 看着像 JSON 又写错了，才值得说
    return error instanceof Mistake && error.what !== "unexpected" ? [{ title: explain(error), note: "JSON", copy: explain(error) }] : [];
  }
});
tool({
  look: { window: { title: () => say("表格和 JSON", "Tables and JSON"), width: 1040, height: 680, minWidth: 720, minHeight: 440, view: (input) => <Browse path={input.files?.[0]} text={input.text} /> } },
  open: { view: (input) => <Open text={input.text} /> },
});
