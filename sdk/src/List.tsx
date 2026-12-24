// 列表：筛好的条目给它，选中、滚动、预览和按键它管。样子和 Atlas 的搜索结果一致。
import { computed, effect, type JSX, List as Rows, type ListRef, signal, Text, untracked, View } from "nsh";
import { colors } from "./host";
import { type Action, handleKeys, perform, searchText, setChrome } from "./tool";

export interface ListProps<T> {
  items: T[];
  id: (item: T) => string;
  title: (item: T) => string;
  /** 右边的小字。 */
  detail?: (item: T) => string;
  /** 左边的图。 */
  icon?: (item: T) => JSX.Element;
  /** 右侧预览；不写就没有预览栏。 */
  preview?: (item: T) => JSX.Element;
  /** 能做的事，第一件是回车。没有选中项时不会叫它。 */
  actions: (item: T, all: T[]) => Action[];
  /** 这一条的文字，能转交给别的工具。 */
  text?: (item: T) => string | undefined;
  /** 列表上面的东西，例如筛选。 */
  header?: JSX.Element;
  /** 没有选中项时也能做的事。 */
  always?: Action[];
  /** 没有条目时写什么。 */
  empty: string;
  placeholder?: string;
  /** 底部左边写什么。 */
  status?: string;
  /** 刚打开时选不选第一条。只有打了字、回车会执行它时才该选。 */
  selectFirst: boolean;
  /** 可以按 `⌘` 加上下键选多条。 */
  multiple?: boolean;
}

const ROW = 44;

export function List<T>(props: ListProps<T>) {
  const cursor = signal<string | null>(null);
  /** 选多条时的起点。 */
  const anchor = signal<string | null>(null);
  let list: ListRef | undefined;
  let scrolled = 0;
  let height = 0;

  const at = (id: string | null) => (id === null ? -1 : props.items.findIndex((item) => props.id(item) === id));
  const index = computed(() => at(cursor()));
  const chosen = computed(() => {
    const [a, b] = [index(), anchor() === null ? index() : at(anchor())];
    return a < 0 || b < 0 ? [] : props.items.slice(Math.min(a, b), Math.max(a, b) + 1);
  });
  const chosenIds = computed(() => new Set(chosen().map(props.id)));

  // 搜索的字变了，才重新选第一条
  let typed = true;
  effect(() => {
    searchText();
    typed = true;
  });
  // 条目换了，例如刚复制了新的：选中的还在就不动
  effect(() => {
    const items = props.items;
    const first = props.selectFirst;
    untracked(() => {
      if (typed || at(cursor()) < 0) cursor.set(first && items[0] !== undefined ? props.id(items[0]) : null);
      typed = false;
      if (at(anchor()) < 0) anchor.set(null);
    });
  });
  effect(() => {
    const item = props.items[index()];
    setChrome({
      placeholder: props.placeholder,
      status: props.status,
      actions: [...(item === undefined ? [] : props.actions(item, chosen())), ...(props.always ?? [])],
      text: item === undefined ? undefined : props.text?.(item),
    });
  });

  const select = (to: number, extend = false) => {
    const next = Math.min(Math.max(to, 0), props.items.length - 1);
    const item = props.items[next];
    if (item === undefined) return;
    if (!extend) anchor.set(null);
    else if (anchor() === null) anchor.set(cursor());
    cursor.set(props.id(item));
    const top = next * ROW;
    const offset = top < scrolled ? top : top + ROW > scrolled + height ? top + ROW - height : scrolled;
    if (offset !== scrolled) list?.scrollToOffset({ offset: (scrolled = offset), animated: false });
  };
  const run = (n: number) => {
    const item = props.items[n];
    const first = item === undefined ? undefined : props.actions(item, n === index() ? chosen() : [item])[0];
    if (first) void perform(first.run);
  };
  handleKeys((key) => {
    if (key === "down") select(index() + 1);
    else if (key === "up") select(index() - 1);
    else if (key === "mod+down" && props.multiple) select(index() + 1, true);
    else if (key === "mod+up" && props.multiple) select(index() - 1, true);
    else if (key === "enter") run(index());
    else if (/^mod\+[1-9]$/.test(key)) run(Number(key.slice(4)) - 1);
  });

  return (
    <View style={{ flex: 1 }}>
    {props.header}
    <View style={{ flex: 1, flexDirection: "row" }}>
      <If
        when={props.items.length > 0}
        else={
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24 }}>
            <Text style={{ fontSize: 15, textAlign: "center", color: colors().sub }}>{props.empty}</Text>
          </View>
        }
      >
        <Rows
          ref={list}
          each={props.items}
          keyExtractor={props.id}
          estimatedItemSize={ROW}
          role="listbox"
          onScroll={({ offset }) => (scrolled = offset.y)}
          onLayout={({ bounds }) => (height = bounds.size.height)}
          style={{ flex: 1 }}
        >
          {(item) => {
            const on = () => chosenIds().has(props.id(item()));
            return (
              <View
                role="option"
                accessibilityLabel={props.title(item())}
                accessibilityState={{ selected: on() }}
                onPress={() => {
                  if (!props.preview || props.id(item()) === cursor()) run(at(props.id(item())));
                  else select(at(props.id(item())));
                }}
                style={{
                  height: ROW, marginHorizontal: 8, paddingHorizontal: 12, borderRadius: 10, flexDirection: "row",
                  alignItems: "center", gap: 12, backgroundColor: on() ? colors().selected : "transparent",
                }}
              >
                {props.icon?.(item())}
                <Text style={{ numberOfLines: 1, flex: 1, fontSize: 15, color: colors().text }}>{props.title(item())}</Text>
                <If when={!props.preview}>
                  <Text style={{ numberOfLines: 1, maxWidth: 220, fontSize: 13, color: colors().sub }}>{props.detail?.(item()) ?? ""}</Text>
                </If>
              </View>
            );
          }}
        </Rows>
      </If>
      <If when={props.preview && props.items[index()]}>
        <View style={{ width: 420, padding: 16, borderLeftWidth: 1, borderLeftColor: colors().selected }}>
          <Each of={[props.items[index()]!]} key={props.id}>{(item) => props.preview!(item())}</Each>
        </View>
      </If>
    </View>
    </View>
  );
}
