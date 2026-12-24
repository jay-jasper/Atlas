// 工具命令的快捷键。工具只能建议，由 Atlas 登记；被占用就标出来。
import { effect, keymap, signal } from "nsh";
import { GlobalShortcut } from "nsh/desktop";
import { t } from "nsh/i18n";
import { shortcut } from "./settings";
import { tools } from "./tools";

const problems = signal<Record<string, string>>({});
/** 这条命令的快捷键为什么用不了；能用是 `undefined`。 */
export const hotkeyProblem = (command: string) => problems()[command];

export interface Wanted {
  command: string;
  title: string;
  keys: string;
}

/** 两条命令要同一个键时，先来的用。`own` 是打开 Atlas 的键，谁也不能占。 */
export function share(all: Wanted[], own: string): { use: Wanted[]; clash: { command: string; with: string }[] } {
  const taken = new Map([[own, "Atlas"]]);
  const use: Wanted[] = [];
  const clash: { command: string; with: string }[] = [];
  for (const wanted of all) {
    const owner = taken.get(wanted.keys);
    if (owner) clash.push({ command: wanted.command, with: owner });
    else {
      taken.set(wanted.keys, wanted.title);
      use.push(wanted);
    }
  }
  return { use, clash };
}

/** 跟着装了哪些工具登记快捷键。在组件里调用。 */
export function bindHotkeys(run: (command: string) => void): void {
  let registered = new Map<string, string>();
  let last = Promise.resolve();
  effect(() => {
    const all = tools()
      .filter((tool) => tool.enabled && !tool.problem)
      .flatMap((tool) => tool.commands.filter((c) => c.hotkey).map((c) => ({ command: c.id, title: c.title, keys: c.hotkey! })));
    const { use, clash } = share(all, shortcut());
    // 一批做完再做下一批，不然同一个键会先登记后取消
    last = last.then(async () => {
      const found: Record<string, string> = {};
      for (const { command, with: owner } of clash) found[command] = t("hotkey.clash", { name: owner });
      const next = new Map(use.map(({ keys, command }) => [keys, command]));
      for (const keys of registered.keys()) if (!next.has(keys)) GlobalShortcut.unregister(keys);
      const kept = new Map<string, string>();
      for (const [keys, command] of next) {
        const ok = registered.has(keys) || (await GlobalShortcut.register(keys, () => run(registered.get(keys) ?? "")));
        if (ok) kept.set(keys, command);
        else found[command] = t("hotkey.used", { keys: keymap.label(keys) });
      }
      registered = kept;
      problems.set(found);
    });
  });
}
