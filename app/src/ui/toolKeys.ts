// 工具开着的时候，面板和工具自己的窗口都要做的：把按键转给它，列出它能做的事。
import { effect, keymap } from "nsh";
import { t } from "../text";
import { chromeOf, takers, tell } from "../runner";
import { chooseLook, lookNow, looksOf } from "../state";
import type { Action } from "./ActionMenu";

/** 这些键 Atlas 自己用，工具的动作不能占。 */
const RESERVED = new Set(["enter", "escape", "up", "down", "mod+up", "mod+down", "mod+k", "mod+,", "mod+w", ...Array.from({ length: 9 }, (_, i) => `mod+${i + 1}`)]);
const always = { when: "always", scope: "window" } as const;

/** 在组件里调用。`tool` 是正开着哪个工具，`typing` 是有没有输入框，`across` 是左右键也归工具。 */
export function bindTool(tool: () => string | undefined, typing: () => boolean, across: () => boolean = () => false): void {
  // 工具的列表由工具管选中项，按键转过去
  effect(() => {
    const id = tool();
    if (!id || !typing()) return;
    for (const key of ["down", "up", "mod+down", "mod+up", ...(across() || chromeOf(id).across ? ["left", "right"] : [])]) keymap.bind(key, () => tell(id, "key", { key }), { ...always, repeat: true });
    for (const key of ["enter", ...Array.from({ length: 9 }, (_, i) => `mod+${i + 1}`)]) keymap.bind(key, () => tell(id, "key", { key }), always);
  });
  effect(() => {
    const id = tool();
    if (!id) return;
    for (const { title, shortcut } of chromeOf(id).actions ?? []) {
      if (!shortcut || RESERVED.has(shortcut)) continue;
      try {
        keymap.bind(shortcut, () => tell(id, "act", { title }), always);
      } catch (error) {
        console.warn(`${id}：${String(error)}`); // 系统留着用的键
      }
    }
  });
}

/** `⌘K` 里的事：工具自己的，能把选中的文字交给谁，换成它的另一套样子，和工具详情。 */
export function toolActions(id: string, run: (command: string, input: { text?: string }) => void, openCard: (tool: string) => void): Action[] {
  const { actions = [], text } = chromeOf(id);
  return [
    ...actions.map(({ title, shortcut }) => ({ title, shortcut, run: () => tell(id, "act", { title }) })),
    ...(text ? takers(id).map((c) => ({ title: c.title, run: () => run(c.id, { text }) })) : []),
    ...looksOf(id).filter((look) => look !== lookNow(id)).map((look) => ({ title: t("look.change", { name: look.name }), run: () => chooseLook(id, look.id) })),
    ...(lookNow(id) ? [{ title: t("look.follow"), run: () => chooseLook(id, "follow") }] : []),
    { title: t("action.card"), run: () => openCard(id) },
  ];
}
