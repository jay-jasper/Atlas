// 鼠标：侧键和指针是一样，滚轮是一样，各自能关。两样都在拦鼠标事件，所以合成一个本地程序，都关着就不运行。
import { openWindow, perform, program, type Running, saveSetting, say, setting, toast, tool } from "atlas-sdk";
import { effect } from "nsh";
import { fire } from "./commands";
import { buttons, calledOf, combos, Desk, does, learned, learning, more, natural, runs, speeds, ways } from "./Desk";

const wanted = () => ({
  buttons: setting("on") === true ? {
    map: Object.fromEntries(buttons().map(({ id, number }) => [number, does(id)])),
    keys: Object.fromEntries(buttons().flatMap(({ id, number }) => (combos()[id] ? [[number, combos()[id]]] : []))),
    linear: setting("linear") === true, speeds: speeds(), bounce: Number(setting("bounce") ?? 0), ways: ways(), skip: setting("skip") ?? [], learn: learning(),
  } : null,
  wheel: setting("wheel") === true ? { smooth: setting("smooth") !== false, speed: Number(setting("speed") ?? 60), natural: natural(), skip: setting("wheelSkip") ?? [] } : null,
});
/** 有一样开着才运行，设置变了就告诉它，都关了就停。一件一件做，连着点开关也不会乱。 */
function follow(): void {
  let helper: Running | undefined;
  let last: Promise<unknown> = Promise.resolve();
  let message = wanted();
  effect(() => {
    message = wanted();
    const run = Boolean(message.buttons ?? message.wheel);
    last = last.then(async () => {
      if (!run) {
        await helper?.stop();
        helper = undefined;
        return;
      }
      helper ??= await program.start<{ ready?: boolean; problem?: string; run?: number; learned?: number }>("mouse", ["stay"], {
        // 它意外退出、重新启动以后什么都不知道，要再说一遍
        message(m) {
          if (m.ready) void helper?.send(message);
          if (m.problem) toast(m.problem, true);
          if (m.learned !== undefined) void perform(() => learned(m.learned!));
          const pressed = buttons().find(({ number }) => number === String(m.run));
          if (pressed) void fire(calledOf(pressed.id), runs()[pressed.id]);
        },
        end: () => { helper = undefined; },
        keep: true,
      });
      await helper.send(message);
    }).catch((error: unknown) => console.warn(String(error)));
  });
}
const flip = (id: "on" | "wheel", opened: () => string, closed: () => string) => async () => {
  const on = setting(id) !== true;
  await saveSetting(id, on);
  toast(on ? opened() : closed());
};
tool({
  setup: { window: { title: () => say("鼠标", "Mouse"), width: 1000, height: 700, minWidth: 860, minHeight: 520, view: () => <Desk /> } },
  toggle: { run: flip("on", () => say("鼠标增强开了", "Mouse buttons are on"), () => say("鼠标增强关了", "Mouse buttons are off")) },
  scroll: { run: flip("wheel", () => say("平滑滚动开了", "Smooth scrolling is on"), () => say("平滑滚动关了", "Smooth scrolling is off")) },
}, () => void Promise.allSettled([natural.ready, speeds.ready, ways.ready, combos.ready, runs.ready, more.ready]).then(follow), undefined, () => openWindow("setup"));
