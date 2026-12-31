import { activity, type Island, type IslandContent, openIsland, say, setting, type Shown, toast, tool } from "atlas-sdk";
import { effect } from "nsh";
import { saved } from "../shared/saved";

let all: Shown[] = [];
const off = saved("off", false);
const on = () => setting<boolean>("on") !== false && !off();
/** 不同的工具可能用一样的编号，合起来才认得出是哪件。 */
const keyOf = (one: Shown) => `${one.tool} ${one.id}`;
const content = (): IslandContent => {
  const wait = setting<string>("wait") ?? "0.3";
  return {
    items: on() ? all.map((one) => ({ id: keyOf(one), title: one.title, label: one.name, note: one.note, progress: one.progress, until: one.until, since: one.since, waiting: one.waiting, quiet: one.quiet, image: one.image, buttons: one.buttons })) : [],
    wait: wait === "click" ? null : Number(wait),
  };
};
function pressed(id: string, button?: string): void {
  const found = all.find((one) => keyOf(one) === id);
  if (!found) return;
  if (button === undefined) activity.press(found);
  else activity.pressButton(found, button);
}

let island: Promise<Island> | undefined;
/** 没有事的时候连窗口都不开。 */
async function show(): Promise<void> {
  const now = content();
  if (!now.items.length) {
    const old = island;
    island = undefined;
    return (await old)?.close();
  }
  if (island) return void (await (await island).set(now));
  const mine = openIsland(now, pressed, () => { if (island === mine) island = undefined; });
  mine.catch(() => { if (island === mine) island = undefined; });
  island = mine;
  await mine;
}
const update = () => void show().catch((error: unknown) => console.warn(String(error)));
tool({
  open: {
    async run() {
      await off.ready;
      if (!on()) return toast(say("刘海岛关着", "The notch island is off"), true);
      if (!all.length) return toast(say("现在没有正在忙的事", "Nothing’s going on right now"));
      if (!island) await show();
      await (await island)?.toggle();
    },
  },
  toggle: {
    async run() {
      await off.set(!off());
      await show();
      toast(off() ? say("刘海岛关掉了", "The notch island is off") : say("刘海岛开着，有事时才出现", "The notch island is on. It appears when something’s happening"));
    },
  },
}, () => {
  activity.watch((next) => {
    all = next;
    update();
  });
  // 关掉、改了停多久，马上算数
  void off.ready.then(() => effect(() => { content(); update(); }));
});
