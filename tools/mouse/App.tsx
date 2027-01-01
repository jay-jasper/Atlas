// 鼠标：侧键和指针是一样，滚轮是一样，各自能关。两样都在拦鼠标事件，所以一起交给 Atlas，都关着就不听。
import { type ButtonDoes, input, type MouseOptions, openWindow, perform, saveSetting, say, setting, toast, tool } from "atlas-sdk";
import { halting, keepUp } from "../shared/keepUp";
import { fire } from "./commands";
import { buttons, calledOf, combos, Desk, does, learned, learning, more, natural, runs, speeds, ways } from "./Desk";

const lit = () => (["on", "wheel"] as const).filter((id) => setting(id) === true);
const { halted, halt } = halting(() => !lit().length);
/** 选了“按一个快捷键”还没录的，按了没反应，也不给应用。 */
const actionOf = (id: string): ButtonDoes => {
  const what = does(id);
  if (what === "run") return "tell";
  if (what === "keys") return combos()[id] ? { send: combos()[id]! } : "block";
  return what as ButtonDoes;
};
/** 两样都关着是空的。关着的那样也写明是空的：换设置时要把原来的换掉。 */
export function wanted(): MouseOptions | null {
  const [on, wheel] = [setting("on") === true, setting("wheel") === true];
  if (halted() || (!on && !wheel)) return null;
  return {
    buttons: on ? Object.fromEntries(buttons().map(({ id, number }) => [number, actionOf(id)])) : {},
    backIn: on ? ways() : {}, skip: on ? setting<string[] | undefined>("skip") ?? [] : [], learn: on && learning(), bounce: on ? Number(setting("bounce") ?? 0) : 0, straight: on && setting("linear") === true, speeds: on ? speeds() : {},
    wheel: wheel ? { smooth: setting("smooth") !== false, step: Number(setting("speed") ?? 60), natural: natural(), skip: setting<string[] | undefined>("wheelSkip") ?? [] } : null,
  };
}
const nameOfPart = (id: string) => (id === "wheel" ? say("滚轮", "The wheel") : id === "pointer" ? say("指针速度", "Pointer speed") : calledOf(buttons().find(({ number }) => number === id)?.id ?? id));
function stopped(): void {
  if (halted()) return;
  toast(say("鼠标功能已全部停用，可在 Atlas 里重新打开", "All mouse features are off. You can turn them back on in Atlas."));
  void perform(() => halt(() => Promise.all(lit().map((id) => saveSetting(id, false)))));
}
const follow = () => keepUp(wanted, (now, gone) => input.mouse(now, {
  button(number) {
    const pressed = buttons().find((one) => one.number === String(number));
    if (pressed) void fire(calledOf(pressed.id), runs()[pressed.id]);
  },
  learned: (number) => void perform(() => learned(number)),
  problem: (text) => toast(text, true),
  refused: (all) => all.forEach(({ id, by }) => by && toast(say(`${nameOfPart(id)}已被“${by}”占用，此处未生效`, `${nameOfPart(id)} is already used by ${by}, so it has no effect here`), true)),
  stopped: () => { gone(); stopped(); },
  end: () => { gone(); toast(say("鼠标监听多次出错，已停止。请关闭后重新打开。", "Mouse monitoring failed repeatedly and has stopped. Turn it off and on again."), true); },
}));
const flip = (id: "on" | "wheel", opened: () => string, closed: () => string) => async () => {
  const on = setting(id) !== true;
  await saveSetting(id, on);
  toast(on ? opened() : closed());
};
tool({
  setup: { window: { title: () => say("鼠标", "Mouse"), width: 1000, height: 700, minWidth: 860, minHeight: 520, view: () => <Desk /> } },
  toggle: { run: flip("on", () => say("鼠标增强已打开", "Mouse enhancements are on"), () => say("鼠标增强已关闭", "Mouse enhancements are off")) },
  scroll: { run: flip("wheel", () => say("平滑滚动已打开", "Smooth scrolling is on"), () => say("平滑滚动已关闭", "Smooth scrolling is off")) },
}, () => void Promise.allSettled([natural.ready, speeds.ready, ways.ready, combos.ready, runs.ready, more.ready]).then(follow), undefined, () => openWindow("setup"));
