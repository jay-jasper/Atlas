// 鼠标：侧键和指针是一样，滚轮是一样，各自能关。两样都在拦鼠标事件，所以合成一个本地程序，都关着就不运行。
import { openWindow, program, type Running, saveSetting, say, setting, toast, tool } from "atlas-sdk";
import { effect } from "nsh";
import { Desk, natural } from "./Desk";

const wanted = () => ({
  buttons: setting("on") === true ? { map: { "2": setting("middle"), "3": setting("rear"), "4": setting("front") }, linear: setting("linear") === true, skip: setting("skip") ?? [] } : null,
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
      helper ??= await program.start<{ ready?: boolean }>("mouse", ["stay"], {
        // 它意外退出、重新启动以后什么都不知道，要再说一遍
        message: (m) => void (m.ready && helper?.send(message)),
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
}, () => void natural.ready.catch(() => {}).then(follow), undefined, () => openWindow("setup"));
