// 键盘：按键映射、防误按、滤重复字，有一样开着才运行程序；F1、F2 换作用只跑一下就走，不用打开映射。
// 访达里的键是另一个程序，两样都关着就不运行。
import { openWindow, perform, program, type Running, saveSetting, say, setting, toast, tool } from "atlas-sdk";
import { effect } from "nsh";
import { Desk } from "./Desk";
import { fire } from "../mouse/commands";
import { showKeys } from "../shared/keys";
import { appOf, echo, finder, guards, runs, setFn, swaps } from "./keys";

const wanted = () => ({ on: setting("on") === true, keep: guards() ? { quit: setting("quit") ?? "off", close: setting("close") ?? "off", place: setting("keepIn") ?? "all", apps: setting("keepApps") ?? [] } : null, echo: echo(), caps: setting("caps") !== false, tap: setting("tap") ?? "caps", hold: setting("hold") ?? "hyper", apps: appOf(), runs: Object.keys(runs()).map(Number), swaps: swaps() });
/** 开着才运行，设置变了就告诉它，关了就停。一件一件做，连着点开关也不会乱。 */
function follow(): void {
  let helper: Running | undefined;
  let last: Promise<unknown> = Promise.resolve();
  let message = wanted();
  effect(() => {
    message = wanted();
    const run = message.on || message.keep !== null || message.echo > 0;
    last = last.then(async () => {
      if (!run) {
        await helper?.stop();
        helper = undefined;
        return;
      }
      helper ??= await program.start<{ ready?: boolean; stopped?: boolean; problem?: string; run?: number }>("keymap", ["stay"], {
        message(m) {
          // 它意外退出、重新启动以后什么都不知道，要再说一遍
          if (m.ready) void helper?.send(message);
          if (m.problem) toast(m.problem, true);
          if (m.run !== undefined) void fire(say(`大写锁定加 ${showKeys({ key: m.run, flags: 0 })} `, `Caps Lock with ${showKeys({ key: m.run, flags: 0 })}`), runs()[m.run]);
          if (!m.stopped) return;
          toast(say("键盘的改动都停用了，在 Atlas 里可以重新打开", "All keyboard changes are off. Turn them back on in Atlas"));
          for (const [id, off] of [["on", false], ["quit", "off"], ["close", "off"], ["echo", "0"], ["cut", false], ["rename", false]] as const) if ((setting(id) ?? off) !== off) void saveSetting(id, off);
        },
        end: () => { helper = undefined; },
        keep: true,
      });
      await helper.send(message);
    }).catch((error: unknown) => console.warn(String(error)));
  });
}
/** 访达里的键开了哪样才听哪样。 */
function followFinder(): void {
  let helper: Running | undefined;
  let last: Promise<unknown> = Promise.resolve();
  effect(() => {
    const now = finder();
    last = last.then(async () => {
      if (!now.cut && !now.rename) {
        await helper?.stop();
        helper = undefined;
      } else if (helper) await helper.send(now);
      // 意外退出又启动时，先把设置再说一遍
      else helper = await program.start("finderkeys", ["stay"], { message: () => {}, end: () => { helper = undefined; }, keep: true, first: finder });
    }).catch((error: unknown) => console.warn(String(error)));
  });
}
tool({
  setup: { window: { title: () => say("键盘", "Keyboard"), width: 1060, height: 785, minWidth: 860, minHeight: 540, view: () => <Desk /> } },
  toggle: {
    async run() {
      const on = setting("on") !== true;
      await saveSetting("on", on);
      toast(on ? say("按键映射开了", "Key remapping is on") : say("按键映射关了", "Key remapping is off"));
    },
  },
  fn: { run: () => setFn() },
}, () => void perform(async () => {
  // 没读到存的就不开始，免得照着空的改
  await Promise.all([appOf.ready, runs.ready, swaps.ready]);
  follow();
  followFinder();
}), undefined, () => openWindow("setup"));
