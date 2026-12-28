import { clipboard, colors, copyText, results, say, setChrome, TextField, toast, tool } from "atlas-sdk";
import { computed, effect, List, signal, Text, View } from "nsh";
import { format, Mistake, type Row, rowsOf } from "./tokens";

const WHAT: Record<Mistake["what"], [string, string]> = {
  end: ["还没写完，少了括号或者值", "It ends too early. A bracket or value is missing"],
  unexpected: ["这里不该是这个", "This doesn’t belong here"],
  string: ["这段文字的引号没配上，或者中间有换行", "This string isn’t closed, or contains a line break"],
  key: ["这里要一个带双引号的键，也可能是多了逗号", "A quoted key goes here, or there is an extra comma"],
  comma: ["前面少了逗号", "A comma is missing before this"],
  extra: ["已经结束了，后面还有别的", "The JSON ended, but there is more after it"],
};
const explain = (error: unknown) =>
  error instanceof Mistake
    ? say(`第 ${error.line} 行第 ${error.column} 个字${error.near ? `“${error.near}”` : ""}：${WHAT[error.what][0]}`, `Line ${error.line}, column ${error.column}${error.near ? ` “${error.near}”` : ""}: ${WHAT[error.what][1]}`)
    : String(error);

function Open(props: { text?: string }) {
  const text = signal(props.text ?? "");
  const search = signal("");
  const closed = signal<ReadonlySet<string>>(new Set());
  const checked = computed(() => {
    if (!text().trim()) return { rows: [] as Row[], error: "" };
    try {
      format(text(), "");
      return { rows: rowsOf(text()), error: "" };
    } catch (error) {
      return { rows: [] as Row[], error: explain(error) };
    }
  });
  // 收起来的里面不显示；搜索时只列对得上的
  const shown = computed(() => {
    const wanted = search().trim().toLowerCase();
    const { rows } = checked();
    if (wanted) return rows.filter((row) => `${row.key} ${row.value}`.toLowerCase().includes(wanted));
    let hidden = Infinity;
    return rows.filter((row) => {
      if (row.depth > hidden) return false;
      hidden = closed().has(row.id) ? row.depth : Infinity;
      return true;
    });
  });
  const fold = (id: string) => closed.update((all) => new Set(all.has(id) ? [...all].filter((x) => x !== id) : [...all, id]));
  const good = () => text().trim() !== "" && !checked().error;
  const put = (next: string) => text.set(next);
  effect(() => {
    setChrome({
      search: false, title: say("整理 JSON", "Format JSON"), unsaved: text() !== (props.text ?? ""),
      status: good() ? say(`${checked().rows.length} 项`, `${checked().rows.length} items`) : checked().error || say("粘贴 JSON", "Paste JSON"),
      actions: good()
        ? [
            { title: say("复制排好的", "Copy formatted"), run: () => copyText(format(text(), "  ")) },
            { title: say("复制压缩的", "Copy minified"), shortcut: "shift+enter", run: () => copyText(format(text(), "")) },
            { title: say("在框里排好", "Format in place"), shortcut: "mod+shift+f", run: () => put(format(text(), "  ")) },
          ]
        : [],
    });
  });
  return (
    <View style={{ flex: 1, paddingTop: 8, paddingHorizontal: 20, gap: 10 }}>
      <TextField testID="text" label="JSON" value={text()} onChange={put} lines={checked().rows.length ? 5 : 14} autoFocus />
      <If when={checked().error}><Text testID="error" accessibilityLiveRegion="polite" style={{ fontSize: 13, color: colors().text }}>{checked().error}</Text></If>
      <If when={checked().rows.length > 1}>
        <TextField testID="find" label={say("找键或值", "Find a key or value")} value={search()} onChange={(v) => search.set(v)} />
        <List each={shown()} estimatedItemSize={24} style={{ flex: 1 }}>
          {(item) => (
            <Each of={[item()]} key={(row) => row.id}>
              {(row) => <Line row={row()} closed={closed().has(row().id)} searching={search().trim() !== ""} fold={() => fold(row().id)} />}
            </Each>
          )}
        </List>
      </If>
    </View>
  );
}

function Line(props: { row: Row; closed: boolean; searching: boolean; fold: () => void }) {
  const { row } = props;
  const holds = row.kind === "object" || row.kind === "array";
  const pick = async () => {
    if (holds && !props.searching) return props.fold();
    await clipboard.write({ text: row.kind === "string" ? (JSON.parse(row.value) as string) : row.value || row.path });
    toast(say(`已复制 ${row.path} 的值`, `Copied the value of ${row.path}`));
  };
  const about = () => (row.kind === "object" ? `{ ${row.count} }` : row.kind === "array" ? `[ ${row.count} ]` : row.value);
  return (
    <View
      role="button"
      accessibilityLabel={`${row.path || "JSON"} ${about()}`}
      accessibilityState={holds ? { expanded: !props.closed } : undefined}
      onPress={() => void pick()}
      style={{ height: 24, flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: props.searching ? 0 : row.depth * 16 }}
    >
      <Text style={{ width: 12, fontSize: 11, color: colors().sub }}>{holds && !props.searching ? (props.closed ? "▸" : "▾") : ""}</Text>
      <Text style={{ numberOfLines: 1, fontSize: 13, color: colors().sub }}>{props.searching ? row.path : row.key || "JSON"}</Text>
      <Text style={{ numberOfLines: 1, flex: 1, fontSize: 13, fontFamily: "Menlo", color: colors().text }}>{about()}</Text>
    </View>
  );
}

results((text) => {
  try {
    const small = format(text, "");
    if (small.length < 3) return [];
    return [
      { title: small.slice(0, 200), note: say("复制排好的", "Copy formatted"), copy: format(text, "  ") },
      { title: small.slice(0, 200), note: say("复制压缩的", "Copy minified"), copy: small },
    ];
  } catch (error) {
    // 看着像 JSON 又写错了，才值得说
    return error instanceof Mistake && error.what !== "unexpected" ? [{ title: explain(error), note: "JSON", copy: explain(error) }] : [];
  }
});
tool({ open: { view: (input) => <Open text={input.text} /> } });
