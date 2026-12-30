// 工具命令的快捷键。工具只能建议，由 Atlas 登记；被占用就标出来。
import { Tools } from "atlas-native";
import { chains, chainId, chainOf, setChainKey } from "./chains";
import { effect, keymap, platform, screenReaderEnabled, signal } from "nsh";
import { GlobalShortcut } from "nsh/desktop";
import { t } from "./text";
import { shortcut } from "./settings";
import { setThingKey, thingOf, things } from "./things";
import { refreshTools, rowOf, seen, type Tool, toolOf, tools } from "./tools";

const problems = signal<Record<string, string>>({});
/** 这条命令的快捷键为什么用不了；能用是 `undefined`。 */
export const hotkeyProblem = (command: string) => problems()[command];

/** 要的键已经给了哪条命令。给了 Atlas 自己，或者被别的应用占着，是 `undefined`。 */
const owners = signal<Record<string, string>>({});
export const hotkeyOwner = (command: string) => owners()[command];

/** 几个键用不了。 */
export const hotkeyTroubles = () => Object.keys(problems()).length;

/** 换一条命令的键，空的是不要。`command` 是全名，也可以是连着做的，或者 `things.ts` 里记住的。 */
export function setHotkey(command: string, keys: string): void {
  if (chainOf(command)) return setChainKey(command, keys);
  if (thingOf(command)) return setThingKey(command, keys);
  const at = command.indexOf("/");
  Tools.setHotkey(command.slice(0, at), command.slice(at + 1), keys);
  refreshTools();
}
/** 能登记到全系统的键：要带修饰键，或者是 F 键，不然平时打字就会碰到。 */
export const globalKeys = (keys: string) => /^(.+\+)?f\d{1,2}$/.test(keys) || /(^|\+)(mod|cmd|ctrl|alt)\+/.test(keys);

/** 同一个键的几种写法换成一种，好比较。 */
export function plainKeys(keys: string): string {
  const parts = keys.split("+");
  const key = parts.pop()!;
  return [...parts.map((one) => (one === "mod" ? (platform.os === "macos" ? "cmd" : "ctrl") : one)).sort(), key].join("+");
}

export interface Wanted {
  command: string;
  title: string;
  keys: string;
}

/** 两条命令要同一个键时，先来的用。`own` 是打开 Atlas 的键，谁也不能占。 */
export function share(all: Wanted[], own: string): { use: Wanted[]; clash: { command: string; with: string; owner?: string }[] } {
  const taken = new Map<string, { title: string; command?: string }>([[plainKeys(own), { title: "Atlas" }]]);
  const use: Wanted[] = [];
  const clash: { command: string; with: string; owner?: string }[] = [];
  for (const wanted of all) {
    const owner = taken.get(plainKeys(wanted.keys));
    if (owner) clash.push({ command: wanted.command, with: owner.title, ...(owner.command && { owner: owner.command }) });
    else {
      taken.set(plainKeys(wanted.keys), wanted);
      use.push(wanted);
    }
  }
  return { use, clash };
}

/** 现在用着的键，不算 `except` 这个工具的。 */
const inUse = (except?: string): Wanted[] => [
  ...chains().filter((one) => one.hotkey && one.steps.length).map((one) => ({ command: chainId(one), title: one.name, keys: one.hotkey! })),
  ...things().filter((one) => one.hotkey).map((one) => ({ command: one.id, title: rowOf(one.id)?.title ?? one.title, keys: one.hotkey! })),
  ...tools()
    .filter((tool) => tool.enabled && !tool.problem && tool.id !== except)
    .flatMap((tool) => tool.commands.filter((c) => c.hotkey).map((c) => ({ command: c.id, title: c.title, keys: c.hotkey! }))),
];

/** 这个键已经是谁的，没人用是空的。 */
export function takenBy(keys: string, tool: string, others: Wanted[] = []): string | undefined {
  const wanted = { command: "", title: "", keys };
  return keys ? share([...inUse(tool), ...others, wanted], shortcut()).clash.find((one) => one.command === "")?.with : undefined;
}

/** 装之前给用户看的键：装过的是他现在用的，没装过的是作者建议的。被占着的、旁白要用的先空着。 */
export function firstKeys(list: Tool[]): Record<string, string> {
  const chosen: Wanted[] = [];
  for (const tool of list) {
    for (const c of seen(tool).filter((one) => one.suggested)) {
      const mine = toolOf(tool.id)?.commands.find((one) => one.id === c.id);
      const known = mine && !mine.suggested;
      const wanted = known ? (mine.hotkey ?? "") : c.suggested!;
      const free = known || (!(screenReaderEnabled() && plainKeys(wanted).startsWith("alt+ctrl+")) && !takenBy(wanted, tool.id, chosen));
      chosen.push({ command: c.id, title: c.title, keys: free ? wanted : "" });
    }
  }
  return Object.fromEntries(chosen.map((one) => [one.command, one.keys]));
}

/** 用户在安装页或教程里同意了这些键。 */
export function agreeKeys(chosen: Record<string, string>): void {
  for (const [command, keys] of Object.entries(chosen)) setHotkey(command, keys);
}

/** 跟着装了哪些工具登记快捷键。在组件里调用。 */
export function bindHotkeys(run: (command: string) => void): void {
  let registered = new Map<string, string>();
  let last = Promise.resolve();
  effect(() => {
    const { use, clash } = share(inUse(), shortcut());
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
      owners.set(Object.fromEntries(clash.flatMap(({ command, owner }) => (owner ? [[command, owner]] : []))));
    });
  });
}
