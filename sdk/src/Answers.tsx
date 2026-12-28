// 边打边出答案的界面，和选中文字时用同一个算法。短的内容打在 Atlas 的搜索框里，长的用 `Editor`。
import { effect, type JSX, signal, Text, View } from "nsh";
import { colors, say } from "./host";
import { TextField } from "./Form";
import { List } from "./List";
import { copyText, type Result } from "./results";
import { searchText, setSearchText } from "./tool";

export interface AnswersProps {
  find: (text: string) => Result[] | Promise<Result[]>;
  /** 从别处带来的文字，先填进搜索框。 */
  text?: string;
  /** 搜索框里写什么。 */
  placeholder: string;
  /** 还没打字时写什么，例如能打哪几种。 */
  hint: string;
  /** 打了字却算不出时写什么。 */
  empty: string;
}

/** 跟着文字算，只留最后一次的。 */
function follow(text: () => string, find: (text: string) => Result[] | Promise<Result[]>) {
  const rows = signal<Result[]>([]);
  const failed = signal("");
  let round = 0;
  effect(() => {
    const now = text();
    const mine = ++round;
    const take = (next: Result[], error = "") => {
      if (mine !== round) return;
      rows.set(next);
      failed.set(error);
    };
    const fail = (error: unknown) => take([], error instanceof Error ? error.message : String(error));
    try {
      const found = find(now);
      if (Array.isArray(found)) take(found);
      else found.then(take, fail);
    } catch (error) {
      fail(error);
    }
  });
  return { rows, failed };
}

const act = (row: Result) => (row.run ?? (() => copyText(row.copy ?? row.title)))();

function Rows(props: { rows: Result[]; empty: string; placeholder?: string; first: boolean }) {
  return (
    <List
      items={props.rows.map((row, i) => ({ ...row, key: `${i}` }))}
      id={(row) => row.key}
      title={(row) => row.title}
      detail={(row) => row.note ?? ""}
      icon={props.rows.some((row) => row.color) ? (row) => <View style={{ width: 24, height: 24, borderRadius: 6, borderWidth: 1, borderColor: colors().selected, backgroundColor: row.color ?? "transparent" }} /> : undefined}
      text={(row) => row.copy ?? row.title}
      selectFirst={props.first}
      placeholder={props.placeholder}
      empty={props.empty}
      actions={(row) => [{ title: row.run ? say("执行", "Run") : say("复制", "Copy"), run: () => act(row) }]}
    />
  );
}

export function Answers(props: AnswersProps) {
  if (props.text) setSearchText(props.text.trim());
  const { rows, failed } = follow(searchText, props.find);
  return <Rows rows={rows()} first={searchText() !== ""} placeholder={props.placeholder} empty={searchText() ? failed() || props.empty : props.hint} />;
}

export interface EditorProps {
  label: string;
  find: (text: string) => Result[] | Promise<Result[]>;
  text?: string;
  /** 写几行高。 */
  lines?: number;
  empty: string;
  /** 输入框下面的选项。 */
  options?: JSX.Element;
}

/** 上面一个大输入框，下面是结果。命令里要写 `"search": false`。 */
export function Editor(props: EditorProps) {
  const text = signal(props.text ?? "");
  const { rows, failed } = follow(text, props.find);
  return (
    <View style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: 10, gap: 10 }}>
        <TextField testID="text" label={props.label} value={text()} onChange={(value) => text.set(value)} lines={props.lines ?? 7} autoFocus />
        {props.options}
        <If when={failed()}><Text accessibilityLiveRegion="polite" style={{ fontSize: 13, color: colors().text }}>{failed()}</Text></If>
      </View>
      <Rows rows={rows()} first={false} empty={text() && !failed() ? props.empty : ""} />
    </View>
  );
}
