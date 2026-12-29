// 键盘：按键映射开着才运行程序；F1、F2 换作用只跑一下就走，不用打开映射。
import { openWindow, perform, program, type Running, saveSetting, say, setting, toast, tool } from "atlas-sdk";
import { effect } from "nsh";
import { Desk } from "./Desk";
import { appOf, setFn, swaps } from "./keys";

const wanted = () => ({ on: true, caps: setting("caps") !== false, tap: setting("tap") ?? "caps", hold: setting("hold") ?? "hyper", apps: appOf(), swaps: swaps() });
/** 开着才运行，设置变了就告诉它，关了就停。一件一件做，连着点开关也不会乱。 */
function follow(): void {
  let helper: Running | undefined;
  let last: Promise<unknown> = Promise.resolve();
  let message = wanted();
  effect(() => {
    const run = setting("on") === true;
    message = wanted();
    last = last.then(async () => {
      if (!run) {
        await helper?.stop();
        helper = undefined;
        return;
      }
      helper ??= await program.start<{ ready?: boolean; stopped?: boolean; problem?: string }>("keymap", ["stay"], {
        message(m) {
          // 它意外退出、重新启动以后什么都不知道，要再说一遍
          if (m.ready) void helper?.send(message);
          if (m.problem) toast(m.problem, true);
          if (!m.stopped) return;
          toast(say("按键映射已停用，在 Atlas 里可以重新打开", "Key remapping is off. Turn it back on in Atlas"));
          void saveSetting("on", false);
        },
        end: () => { helper = undefined; },
        keep: true,
      });
      await helper.send(message);
    }).catch((error: unknown) => console.warn(String(error)));
  });
}
tool({
  setup: { window: { title: () => say("键盘", "Keyboard"), width: 1060, height: 740, minWidth: 860, minHeight: 540, view: () => <Desk /> } },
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
  await Promise.all([appOf.ready, swaps.ready]);
  follow();
}), undefined, () => openWindow("setup"));
