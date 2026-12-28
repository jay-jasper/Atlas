// 一格一格排的列表，例如表情、图片。可以分组，方向键在格子之间走。
import { cleanup, computed, effect, type JSX, List as Rows, type ListRef, signal, Text, View } from "nsh";
import { colors, post } from "./host";
import { type PickProps, usePick } from "./List";
import { searchText } from "./tool";

export interface GridProps<T> extends PickProps<T> {
  columns: number;
  /** 一格多高。 */
  cell: number;
  title: (item: T) => string;
  render: (item: T) => JSX.Element;
  /** 属于哪一组；挨着的同一组写一个标题。 */
  group?: (item: T) => string;
  /** 没有条目时写什么。 */
  empty: string;
  header?: JSX.Element;
}
interface Line<T> {
  id: string;
  title?: string;
  cells: { item: T; index: number }[];
}

export function Grid<T>(props: GridProps<T>) {
  let list: ListRef | undefined;
  /** 打了字以后，左右键先归输入框；按过上下键，才在格子里走。 */
  const walked = signal(false);
  effect(() => {
    searchText();
    walked.set(false);
  });
  effect(() => post("ui.set", { across: searchText() === "" || walked() }));
  cleanup(() => post("ui.set", { across: false }));
  const lines = computed(() => {
    const all: Line<T>[] = [];
    let group: string | undefined;
    props.items.forEach((item, index) => {
      const mine = props.group?.(item);
      if (mine !== undefined && mine !== group) all.push({ id: `组 ${mine}`, title: mine, cells: [] });
      const last = all.at(-1);
      if (!last || last.title !== undefined || last.cells.length === props.columns) all.push({ id: props.id(item), cells: [{ item, index }] });
      else last.cells.push({ item, index });
      group = mine;
    });
    return all;
  });
  const lineOf = (index: number) => lines().findIndex((line) => line.cells.some((cell) => cell.index === index));
  const pick = usePick(
    {
      get items() { return props.items; }, get selectFirst() { return props.selectFirst; }, get loading() { return props.loading; }, get always() { return props.always; },
      get placeholder() { return props.placeholder; }, get status() { return props.status; }, get text() { return props.text; },
      id: (item: T) => props.id(item), actions: (item: T, all: T[]) => props.actions(item, all),
      move(from, key) {
        if (key === "left" || key === "right") return from + (key === "right" ? 1 : -1);
        walked.set(true);
        const rows = lines().filter((line) => line.cells.length);
        const at = rows.findIndex((line) => line.cells.some((cell) => cell.index === from));
        const next = rows[at + (key === "down" ? 1 : -1)];
        if (!next) return from;
        return next.cells[Math.min(from - rows[at]!.cells[0]!.index, next.cells.length - 1)]!.index;
      },
    },
    (index) => list?.scrollToIndex({ index: lineOf(index) }),
  );
  return (
    <View style={{ flex: 1 }}>
      {props.header}
      <If when={props.items.length} else={<View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><Text style={{ fontSize: 13, color: colors().sub }}>{props.loading ? "" : props.empty}</Text></View>}>
        <Rows ref={(ref) => (list = ref)} each={lines()} keyExtractor={(line) => line.id} estimatedItemSize={props.cell} role="listbox" style={{ flex: 1 }}>
          {(line) => (
            <If when={line().title === undefined} else={<Text role="header" style={{ paddingHorizontal: 24, paddingTop: 12, paddingBottom: 4, fontSize: 12, fontWeight: 600, color: colors().sub }}>{line().title ?? ""}</Text>}>
              <View style={{ flexDirection: "row", paddingHorizontal: 16 }}>
                <Each of={Array.from({ length: props.columns }, (_, i) => line().cells[i] ?? null)}>
                  {(cell) => (
                    <View style={{ flex: 1, height: props.cell, padding: 2 }}>
                      <If when={cell()}>
                        {(found) => (
                          <View
                            role="option"
                            accessibilityLabel={props.title(found().item)}
                            accessibilityState={{ selected: pick.isOn(found().item) }}
                            onPress={() => pick.press(found().item, true)}
                            style={{ flex: 1, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: pick.isOn(found().item) ? colors().selected : "transparent" }}
                          >
                            {props.render(found().item)}
                          </View>
                        )}
                      </If>
                    </View>
                  )}
                </Each>
              </View>
            </If>
          )}
        </Rows>
      </If>
    </View>
  );
}
