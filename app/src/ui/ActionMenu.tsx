// `⌘K`：选中的这一项还能做什么。打开时没有选中项，能打字筛选。
import { computed, type InputRef, keymap, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import { colors } from "../state";
import { alpha } from "../theme";
import { accent } from "./parts";

export interface Action {
  title: string;
  /** 不开菜单也能按的键。 */
  shortcut?: string;
  run: () => void;
}

/** 菜单最高多少；面板太矮时要给它留出这么多。 */
export const MENU_HEIGHT = 260;

export function ActionMenu(props: { actions: Action[]; close: () => void }) {
  const query = signal("");
  const cursor = signal(-1);
  let input: InputRef | undefined;
  const found = computed(() => props.actions.filter((a) => a.title.toLowerCase().includes(query().trim().toLowerCase())));
  const choose = (action: Action | undefined) => {
    if (!action) return;
    props.close();
    action.run();
  };
  const move = (by: number) => {
    if (found().length) cursor.set(Math.min(Math.max(cursor() + by, 0), found().length - 1));
  };
  const always = { when: "always", scope: "window" } as const;
  keymap.bind("down", () => move(1), { ...always, repeat: true });
  keymap.bind("up", () => move(-1), { ...always, repeat: true });
  keymap.bind("enter", () => choose(found()[cursor()]), always);
  keymap.bind("escape", () => props.close(), always);
  keymap.bind("mod+k", () => props.close(), always);

  return (
    <View
      role="menu"
      accessibilityLabel={t("menu.label")}
      style={{
        position: "absolute", right: 12, bottom: 44, width: 280, maxHeight: MENU_HEIGHT, padding: 6, borderRadius: 14,
        backgroundColor: colors().panel, borderWidth: 1, borderColor: alpha(colors().text, 0.18),
        boxShadow: `0 8px 28px ${alpha("#000000", 0.28)}`,
      }}
    >
      <Each of={found()} key={(action) => action.title}>
        {(action, i) => (
          <View
            role="menuitem"
            accessibilityState={{ selected: cursor() === i() }}
            onPress={() => choose(action())}
            style={{
              height: 28, paddingHorizontal: 10, borderRadius: 8, flexDirection: "row", alignItems: "center",
              backgroundColor: cursor() === i() ? accent() : "transparent",
            }}
          >
            <Text style={{ flex: 1, fontSize: 13, color: cursor() === i() ? "#FFFFFF" : colors().text }}>{action().title}</Text>
            <Text style={{ fontSize: 12, color: cursor() === i() ? "#FFFFFFE0" : colors().sub }}>{action().shortcut ? keymap.label(action().shortcut!) : ""}</Text>
          </View>
        )}
      </Each>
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
    </View>
  );
}
