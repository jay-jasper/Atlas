import { changeSetting, menuBar, overlay, perform, say, setting, toast, tool } from "atlas-sdk";
import { effect, signal, untracked } from "nsh";
import { barNow, menuOf, within } from "./bar";

/** 滚一格调多少。 */
const STEP = 5;
/** 停下来多久才真的换：换一次要重铺一遍，边滚边换会闪。 */
const SETTLE_MS = 200;
const level = () => within(Number(setting("depth") ?? 45));
const on = signal(false);
let stop: Promise<() => void> | undefined;
/** 现在铺着的是多暗。 */
let laid = 0;
async function turnOff(): Promise<void> {
  const was = stop;
  stop = undefined;
  on.set(false);
  (await was)?.();
}
function turnOn(to = level()): Promise<unknown> {
  const ended = () => {
    if (stop !== mine) return;
    stop = undefined;
    on.set(false);
  };
  // 已经开着的，Atlas 会换掉旧的那份；新的没铺成，旧的也收掉，不然关不了
  const old = stop;
  const mine = overlay.dim(to / 100, ended);
  stop = mine;
  laid = to;
  on.set(true);
  mine.catch(() => { ended(); void old?.then((close) => close(), () => {}); });
  return mine;
}

/** 正在滚到哪，还没换。 */
const aim = signal<number | null>(null);
let settling: ReturnType<typeof setTimeout> | undefined;
async function settle(): Promise<void> {
  const to = aim();
  if (to === null) return;
  try {
    if (to !== level()) await changeSetting("depth", to);
    if (stop && laid !== to) await turnOn(to);
  } finally {
    if (aim() === to) aim.set(null);
  }
}
menuBar.onScroll((steps) => {
  if (!stop) return; // 关着时滚轮多半是路过，不打开
  aim.set(within((aim() ?? level()) + steps * STEP));
  clearTimeout(settling);
  settling = setTimeout(() => void perform(settle), SETTLE_MS);
});
menuBar.onItem(async (id) => {
  const to = within(Number(id.slice("level ".length)));
  await changeSetting("depth", to);
  if (!stop || laid !== to) await turnOn(to);
});
tool({
  toggle: {
    async run() {
      if (stop) {
        await turnOff();
        toast(say("已关闭压暗", "Dimming is off"));
      } else {
        await turnOn();
        toast(say("已打开压暗，只有当前窗口保持明亮", "Dimming is on. Only the current window stays bright."));
      }
    },
  },
}, () => {
  if (setting<boolean>("on")) void perform(turnOn);
  // 开着时改了设置，马上照新的来
  effect(() => { const to = level(); untracked(() => { if (stop && laid !== to) void perform(() => turnOn(to)); }); });
  effect(() => { if (menuBar.on()) menuBar.set(barNow(on(), aim() ?? level())); });
  effect(() => { if (menuBar.on()) menuBar.menu(menuOf(on(), level())); });
});
