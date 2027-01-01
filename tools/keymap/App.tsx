// 键盘：按键映射、防误按、滤重复字、访达里的键，有一样开着才听键盘；F1、F2 换作用只跑一下就走，不用打开映射。
import { apps, input, type InputEvents, type KeyboardOptions, type KeyRule, openWindow, perform, saveSetting, say, setting, toast, tool } from "atlas-sdk";
import { platform } from "nsh";
import { Desk } from "./Desk";
import { fire } from "../mouse/commands";
import { halting, keepUp } from "../shared/keepUp";
import { showKeys } from "../shared/keys";
import { appOf, echo, finder, runs, setFn, swaps } from "./keys";

const OFF = [["on", false], ["quit", "off"], ["close", "off"], ["echo", "0"], ["cut", false], ["rename", false]] as const;
const left = () => OFF.filter(([id, off]) => (setting(id) ?? off) !== off);
const { halted, halt } = halting(() => !left().length);
const on = () => setting("on") === true;
const mac = platform.os !== "windows";

/** 换键和防误按。换完是 ⌘Q 的，照样防。 */
export function rules(): KeyRule[] {
  const where = String(setting("keepIn") ?? "all");
  const list = setting<string[] | undefined>("keepApps") ?? [];
  const inApps = where === "only" ? { apps: { only: list } } : where === "except" ? { apps: { not: list } } : {};
  const guard = (id: "quit" | "close", keys: string, hold: string, twice: string): KeyRule[] => {
    const how = setting(id);
    if (how !== "hold" && how !== "twice") return [];
    return [{ id, when: { keys, ...inApps }, then: { needs: how === "hold" ? { hold: 0.8 } : { twice: 1.5 }, say: how === "hold" ? hold : twice } }];
  };
  return [
    ...(on() ? swaps().map(({ app, from, to }): KeyRule => ({ id: `${showKeys(from)} ${app}`, when: { keys: from, ...(app ? { apps: { only: [app] } } : {}) }, then: { send: to } })) : []),
    ...guard("quit", mac ? "mod+q" : "alt+f4", say("按住，退出{app}", "Hold to quit {app}"), say("再按一次，退出{app}", "Press again to quit {app}")),
    ...guard("close", "mod+w", say("按住，关掉这个窗口", "Hold to close this window"), say("再按一次，关掉这个窗口", "Press again to close this window")),
  ];
}
/** 大写锁定、重复的字、访达里的键。都没开就是空的。 */
export function board(): KeyboardOptions | null {
  const caps = on() && setting("caps") !== false;
  const { cut, rename } = finder();
  if (!caps && !echo() && !cut && !rename) return null;
  return {
    caps: caps ? { tap: (setting("tap") ?? "caps") as "caps", hold: (setting("hold") ?? "hyper") as "hyper", keys: [...new Set([...Object.keys(appOf()), ...Object.keys(runs())])].map(Number) } : null,
    repeats: echo(),
    finder: { cut, rename },
  };
}
/** 按住大写锁定按了一个配过的键：选了命令就运行，不然打开应用。 */
async function chord(key: number): Promise<void> {
  const name = showKeys({ key, flags: 0 });
  if (key in runs()) return fire(say(`大写锁定加 ${name} `, `Caps Lock with ${name}`), runs()[key]);
  const app = appOf()[key];
  if (app) await apps.open(app).catch(() => toast(say("没有找到这个应用", "That app isn’t installed"), true));
}
/** ⌃⌥⌘⎋：开关也都关掉，不然重开以后又回来了。 */
function stopped(): void {
  if (halted()) return;
  toast(say("键盘的改动都停用了，在 Atlas 里可以重新打开", "All keyboard changes are off. Turn them back on in Atlas"));
  void perform(() => halt(() => Promise.all(left().map(([id, off]) => saveSetting(id, off)))));
}
const events = (gone: () => void, nameOf: (id: string) => string): InputEvents => ({
  stopped: () => { gone(); stopped(); },
  problem: (text) => toast(text, true),
  refused: (all) => all.forEach(({ id, by }) => by && toast(say(`${nameOf(id)}被“${by}”先用着，这里没有生效`, `${by} is already using ${nameOf(id)}, so it has no effect here`), true)),
  end: () => { gone(); toast(say("听键盘的那部分一直出错，先停下了。关掉再打开试试", "The part that listens to the keyboard kept failing and has stopped. Turn it off and on again"), true); },
});
const ruleName = (id: string) => (id === "quit" ? (mac ? "⌘Q" : "Alt+F4") : id === "close" ? (mac ? "⌘W" : "Ctrl+W") : id.split(" ")[0]!);
const partName = (id: string) => (id === "caps" ? say("大写锁定键", "Caps Lock") : id === "cut" ? say("访达里的 ⌘X、⌘V", "⌘X and ⌘V in Finder") : say("访达里的 F2", "F2 in Finder"));

tool({
  setup: { window: { title: () => say("键盘", "Keyboard"), width: 1060, height: 785, minWidth: 860, minHeight: 540, view: () => <Desk /> } },
  toggle: {
    async run() {
      const next = !on();
      await saveSetting("on", next);
      toast(next ? say("按键映射开了", "Key remapping is on") : say("按键映射关了", "Key remapping is off"));
    },
  },
  fn: { run: () => setFn() },
}, () => void perform(async () => {
  // 没读到存的就不开始，免得照着空的改
  await Promise.all([appOf.ready, runs.ready, swaps.ready]);
  keepUp(() => { const all = halted() ? [] : rules(); return all.length ? all : null; }, (all, gone) => input.rules(all, events(gone, ruleName)));
  keepUp(() => (halted() ? null : board()), (now, gone) => input.keyboard(now, { ...events(gone, partName), key: (key) => void chord(key) }));
}), undefined, () => openWindow("setup"));
