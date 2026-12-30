// `⌘K`：选中的这一项还能做什么。打开时没有选中项，能打字筛选。
import { computed, type InputRef, type JSX, keymap, Scroll, type ScrollRef, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "../text";
import { fontOf, Skinned } from "../state";
import { alpha } from "../theme";
import { accentOf, inkOn } from "./parts";

export interface Action {
  title: string;
  /** 不开菜单也能按的键。 */
  shortcut?: string;
  run?: () => void;
  /** 不离开菜单，就在这里改：录快捷键、起别名。 */
  edit?: (done: () => void) => JSX.Element;
  /** 里面还有一层，点开才去问有哪些。 */
  more?: () => Promise<Action[]>;
}

/** 菜单最高多少；面板太矮时要给它留出这么多。 */
export const MENU_HEIGHT = 394;
const LINE = 28;
/** 一次看得见几条，多的滚；露半条，看得出下面还有。 */
const MOST = LINE * 11.5;

export function ActionMenu(props: { actions: Action[]; /** 直接按了它的键：一打开就在它里面。 */ start?: Action; close: () => void }) {
  const skin = Skinned();
  const colors = () => skin().colors;
  const accent = () => accentOf(skin());
  const query = signal("");
  const cursor = signal(-1);
  /** 正在就地改哪一项。 */
  const editing = signal<Action | null>(null);
  /** 正在哪一层里面。 */
  const deeper = signal<{ title: string; actions: Action[] | null } | null>(null);
  let input: InputRef | undefined;
  const found = computed(() => (deeper() ? (deeper()!.actions ?? []) : props.actions).filter((a) => a.title.toLowerCase().includes(query().trim().toLowerCase())));
  const choose = (action: Action | undefined) => {
    if (!action) return;
    if (action.edit) return editing.set(action);
    if (action.more) return void go(action);
    props.close();
    action.run?.();
  };
  const reset = () => {
    query.set("");
    cursor.set(-1);
  };
  const go = async (action: Action) => {
    reset();
    deeper.set({ title: action.title, actions: null });
    const actions = await action.more!().catch(() => []);
    if (deeper()?.title === action.title) deeper.set({ title: action.title, actions });
  };
  const back = () => {
    if (editing()) editing.set(null);
    else if (deeper() && !props.start) { deeper.set(null); reset(); }
    else props.close();
  };
  if (props.start) choose(props.start);
  let scroller: ScrollRef | undefined;
  let scrolled = 0;
  const move = (by: number) => {
    if (!found().length || editing()) return;
    cursor.set(Math.min(Math.max(cursor() + by, 0), found().length - 1));
    const top = cursor() * LINE;
    const to = top < scrolled ? top : Math.max(scrolled, top + LINE - MOST);
    if (to !== scrolled) scroller?.scrollTo({ y: (scrolled = to), animated: false });
  };
  const always = { when: "always", scope: "window" } as const;
  keymap.bind("down", () => move(1), { ...always, repeat: true });
  keymap.bind("up", () => move(-1), { ...always, repeat: true });
  keymap.bind("enter", () => (editing() ? props.close() : choose(found()[cursor()])), always);
  keymap.bind("escape", back, always);
  keymap.bind("mod+k", () => props.close(), always);

  return (
    <View
      role="menu"
      class={fontOf(skin())}
      accessibilityLabel={t("menu.label")}
      style={{
        position: "absolute", right: 12, bottom: 44, width: 280, maxHeight: MENU_HEIGHT, padding: 6, borderRadius: 14,
        backgroundColor: colors().panel, borderWidth: 1, borderColor: alpha(colors().text, 0.18),
        boxShadow: `0 8px 28px ${alpha("#000000", 0.28)}`,
      }}
    >
      <If when={editing()}>
        {(one) => (
          <View style={{ padding: 8, gap: 8 }}>
            <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: colors().text }}>{one().title}</Text>
            {one().edit!(props.close)}
          </View>
        )}
      </If>
      <If when={!editing()}>
      <If when={deeper()}>
        {(one) => (
          <Text role="header" style={{ paddingHorizontal: 10, paddingVertical: 6, fontSize: 12, fontWeight: 600, color: colors().sub }}>
            {one().actions?.length === 0 ? t("menu.none") : one().title}
          </Text>
        )}
      </If>
      <Scroll ref={scroller} onScroll={({ offset }) => (scrolled = offset.y)} style={{ height: Math.min(found().length * LINE, MOST) }}>
      <Each of={found()} key={(action) => action.title}>
        {(action, i) => (
          <View
            role="menuitem"
            accessibilityState={{ selected: cursor() === i() }}
            onPress={() => choose(action())}
            style={{
              height: LINE, paddingHorizontal: 10, borderRadius: 8, flexDirection: "row", alignItems: "center",
              backgroundColor: cursor() === i() ? accent() : "transparent",
            }}
          >
            <Text style={{ flex: 1, fontSize: 13, color: cursor() === i() ? inkOn(accent()) : colors().text }}>{action().title}</Text>
            <Text style={{ fontSize: 12, color: cursor() === i() ? inkOn(accent()) : colors().sub }}>{action().shortcut ? keymap.label(action().shortcut!) : ""}</Text>
          </View>
        )}
      </Each>
      </Scroll>
      <Input
        ref={input}
        testID="menu-search"
        autoFocus
        autoCorrect={false}
        autoCapitalize="none"
        submitBehavior="submit"
        accessibilityLabel={t("menu.hint")}
        placeholder={t("menu.hint")}
        value={query()}
        onChange={({ value }) => {
          query.set(value);
          cursor.set(value.trim() ? 0 : -1);
        }}
        style={{ height: 34, paddingHorizontal: 10, fontSize: 13, color: colors().text, placeholderColor: colors().sub }}
      />
      </If>
    </View>
  );
}
