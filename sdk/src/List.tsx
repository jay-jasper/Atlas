// 列表：筛好的条目给它，选中、滚动、预览和按键它管。样子和 Atlas 的搜索结果一致。
import { computed, effect, type JSX, List as Rows, type ListRef, signal, Text, untracked, View } from "nsh";
import { frame } from "./frame";
import { colors } from "./host";
import { type Action, handleKeys, perform, searchText, setChrome } from "./tool";

export interface PickProps<T> {
  items: T[];
  id: (item: T) => string;
  /** 能做的事，第一件是回车。没有选中项时不会叫它。 */
  actions: (item: T, all: T[]) => Action[];
  /** 这一条的文字，能转交给别的工具。 */
  text?: (item: T) => string | undefined;
  /** 没有选中项时也能做的事。 */
  always?: Action[];
  /** 条目还没读好。这时按的键先记着。 */
  loading?: boolean;
  placeholder?: string;
  /** 底部左边写什么。 */
  status?: string;
  /** 刚打开时选不选第一条。只有打了字、回车会执行它时才该选。 */
  selectFirst: boolean;
  /** 可以按 `⌘` 加上下键选多条。 */
  multiple?: boolean;
  /** 不是一条条竖着排时，从第几条按方向键到第几条。 */
  move?: (from: number, key: "up" | "down" | "left" | "right") => number;
}

export interface ListProps<T> extends PickProps<T> {
  title: (item: T) => string;
  /** 右边的小字。 */
  detail?: (item: T) => string;
  /** 左边的图。 */
  icon?: (item: T) => JSX.Element;
  /** 右侧预览；不写就没有预览栏。工具自己的窗口里不显示，那里用 `Floating`。 */
  preview?: (item: T) => JSX.Element;
  /** 列表上面的东西，例如筛选。 */
  header?: JSX.Element;
  /** 没有条目时写什么。 */
  empty: string;
}

const ROW = 44;

/**
 * 选中、多选、按键和 `⌘K`，不管样子。自己画条目时用它，例如横着排的卡片。
 * `reveal` 把第几条滚到看得见的地方。
 */
export function usePick<T>(props: PickProps<T>, reveal: (index: number) => void) {
  const cursor = signal<string | null>(null);
  /** 选多条时的起点。 */
  const anchor = signal<string | null>(null);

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
    reveal(next);
  };
  const run = (n: number) => {
    const item = props.items[n];
    const first = item === undefined ? undefined : props.actions(item, n === index() ? chosen() : [item])[0];
    if (first) void perform(first.run);
  };
  const press = (key: string) => {
    if (props.move && (key === "up" || key === "down" || key === "left" || key === "right")) select(index() < 0 ? 0 : props.move(index(), key));
    else if (key === "down" || key === "right") select(index() + 1);
    else if (key === "up" || key === "left") select(index() - 1);
    else if (key === "mod+down" && props.multiple) select(index() + 1, true);
    else if (key === "mod+up" && props.multiple) select(index() - 1, true);
    else if (key === "enter") run(index());
    else if (/^mod\+[1-9]$/.test(key)) run(Number(key.slice(4)) - 1);
    else if (key === "clear") {
      anchor.set(null);
      cursor.set(null);
    }
  };
  effect(() => {
    const handler = props.loading ? undefined : press;
    untracked(() => handleKeys(handler));
  });

  return {
    /** 选中的是第几条；没有是 -1。 */
    index,
    isOn: (item: T) => chosenIds().has(props.id(item)),
    /** 点了一条：第一下选中，再点一下做第一件事。`once` 是一下就做。 */
    press(item: T, once = false) {
      const id = props.id(item);
      if (once || id === cursor()) run(at(id));
      else select(at(id));
    },
  };
}

export function List<T>(props: ListProps<T>) {
  let list: ListRef | undefined;
  let scrolled = 0;
  let height = 0;
  const { index, isOn, press } = usePick(props, (next) => {
    const top = next * ROW;
    const offset = top < scrolled ? top : top + ROW > scrolled + height ? top + ROW - height : scrolled;
    if (offset !== scrolled) list?.scrollToOffset({ offset: (scrolled = offset), animated: false });
  });
  const preview = () => (frame() ? undefined : props.preview);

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
            const on = () => isOn(item());
            return (
              <View
                role="option"
                accessibilityLabel={props.title(item())}
                accessibilityState={{ selected: on() }}
                onPress={() => press(item(), !preview())}
                style={{
                  height: ROW, marginHorizontal: 8, paddingHorizontal: 12, borderRadius: 10, flexDirection: "row",
                  alignItems: "center", gap: 12, backgroundColor: on() ? colors().selected : "transparent",
                }}
              >
                {props.icon?.(item())}
                <Text style={{ numberOfLines: 1, flex: 1, fontSize: 15, color: colors().text }}>{props.title(item())}</Text>
                <If when={!preview()}>
                  <Text style={{ numberOfLines: 1, maxWidth: 220, fontSize: 13, color: colors().sub }}>{props.detail?.(item()) ?? ""}</Text>
                </If>
              </View>
            );
          }}
        </Rows>
      </If>
      <If when={preview() && props.items[index()]}>
        <View style={{ width: 420, padding: 16, borderLeftWidth: 1, borderLeftColor: colors().selected }}>
          <Each of={[props.items[index()]!]} key={props.id}>{(item) => props.preview!(item())}</Each>
        </View>
      </If>
    </View>
    </View>
  );
}
