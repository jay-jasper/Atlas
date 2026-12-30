// 按层看 JSON：收起、展开、找，点一行复制值，右边复制路径。面板和大窗口共用。
import { clipboard, perform, say, toast } from "atlas-sdk";
import { computed, type JSX, List, platform, signal, Text, View } from "nsh";
import { format, Mistake, type Row, rowsOf } from "./tokens";

const WHAT: Record<Mistake["what"], [string, string]> = {
  end: ["还没写完，少了括号或者值", "It ends too early. A bracket or value is missing"],
  unexpected: ["这里不该是这个", "This doesn’t belong here"],
  string: ["这段文字的引号没配上，或者中间有换行", "This string isn’t closed, or contains a line break"],
  key: ["这里要一个带双引号的键，也可能是多了逗号", "A quoted key goes here, or there is an extra comma"],
  comma: ["前面少了逗号", "A comma is missing before this"],
  extra: ["已经结束了，后面还有别的", "The JSON ended, but there is more after it"],
};
export const explain = (error: unknown) =>
  error instanceof Mistake
    ? say(`第 ${error.line} 行第 ${error.column} 个字${error.near ? `“${error.near}”` : ""}：${WHAT[error.what][0]}`, `Line ${error.line}, column ${error.column}${error.near ? ` “${error.near}”` : ""}: ${WHAT[error.what][1]}`)
    : String(error);

/** 每一行，写错了的话错在哪。 */
export function check(text: string): { rows: Row[]; error: string } {
  if (!text.trim()) return { rows: [], error: "" };
  try {
    format(text, "");
    return { rows: rowsOf(text), error: "" };
  } catch (error) {
    return { rows: [], error: explain(error) };
  }
}
/** 能排成表：最外面是数组，或者第一层有一组对象。 */
export const isList = (rows: Row[]) => (rows[0]?.kind === "array" && rows[0].count > 0) || rows.some((row, i) => row.depth === 1 && row.kind === "array" && rows[i + 1]?.depth === 2 && rows[i + 1]!.kind === "object");

export interface Ink {
  text: string;
  sub: string;
  selected: string;
}
export function Tree(props: { rows: Row[]; search: string; ink: Ink; empty?: JSX.Element }) {
  const closed = signal<ReadonlySet<string>>(new Set());
  const searching = () => props.search.trim() !== "";
  // 收起来的里面不显示；搜索时只列对得上的
  const shown = computed(() => {
    const wanted = props.search.trim().toLowerCase();
    if (wanted) return props.rows.filter((row) => `${row.key} ${row.value}`.toLowerCase().includes(wanted));
    let hidden = Infinity;
    return props.rows.filter((row) => {
      if (row.depth > hidden) return false;
      hidden = closed().has(row.id) ? row.depth : Infinity;
      return true;
    });
  });
  const fold = (id: string) => closed.update((all) => new Set(all.has(id) ? [...all].filter((x) => x !== id) : [...all, id]));
  return (
    <If when={shown().length} else={<Text style={{ paddingVertical: 24, fontSize: 13, textAlign: "center", color: props.ink.sub }}>{say("没有找到", "Nothing found")}</Text>}>
      <List each={shown()} estimatedItemSize={24} style={{ flex: 1 }}>
        {(item) => (
          <Each of={[item()]} key={(row) => row.id}>
            {(row) => <Line row={row()} ink={props.ink} closed={closed().has(row().id)} searching={searching()} fold={() => fold(row().id)} />}
          </Each>
        )}
      </List>
    </If>
  );
}

const MONO = platform.os === "macos" ? "Menlo" : "Consolas";
function Line(props: { row: Row; ink: Ink; closed: boolean; searching: boolean; fold: () => void }) {
  const { row } = props;
  const holds = row.kind === "object" || row.kind === "array";
  const copyPath = () => perform(async () => { await clipboard.write({ text: row.path }); toast(say(`已复制路径 ${row.path}`, `Copied the path ${row.path}`)); });
  const pick = () => {
    if (holds && !props.searching) return props.fold();
    if (holds) return void copyPath();
    void perform(async () => {
      await clipboard.write({ text: row.kind === "string" ? (JSON.parse(row.value) as string) : row.value });
      toast(say(`已复制 ${row.path} 的值`, `Copied the value of ${row.path}`));
    });
  };
  const about = () => (row.kind === "object" ? `{ ${row.count} }` : row.kind === "array" ? `[ ${row.count} ]` : row.value);
  return (
    <View class="group" style={{ height: 24, flexDirection: "row", alignItems: "center", borderRadius: 6 }} hoverStyle={{ backgroundColor: props.ink.selected }}>
      <View
        role="button"
        accessibilityLabel={`${row.path || "JSON"} ${about()}`}
        accessibilityState={holds ? { expanded: !props.closed } : undefined}
        onPress={pick}
        style={{ flex: 1, height: 24, flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: 4 + (props.searching ? 0 : row.depth * 16) }}
      >
        <Text style={{ width: 12, fontSize: 11, color: props.ink.sub }}>{holds && !props.searching ? (props.closed ? "▸" : "▾") : ""}</Text>
        <Text style={{ numberOfLines: 1, fontSize: 13, color: props.ink.sub }}>{props.searching ? row.path : row.key || "JSON"}</Text>
        <Text style={{ numberOfLines: 1, flex: 1, fontSize: 13, fontFamily: MONO, color: props.ink.text }}>{about()}</Text>
      </View>
      <If when={row.path}>
        <View role="button" accessibilityLabel={say(`复制路径 ${row.path}`, `Copy the path ${row.path}`)} onPress={() => void copyPath()} class="opacity-0 group-hover:opacity-100" style={{ height: 24, paddingHorizontal: 8, justifyContent: "center" }}>
          <Text style={{ fontSize: 12, color: props.ink.sub }}>{say("复制路径", "Copy path")}</Text>
        </View>
      </If>
    </View>
  );
}
