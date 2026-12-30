import { activity, program, type Running, say, setting, type Shown, toast, tool } from "atlas-sdk";
import { effect } from "nsh";
import { saved } from "../shared/saved";

let all: Shown[] = [];
let helper: Promise<Running> | undefined;
const off = saved("off", false);
const on = () => setting<boolean>("on") !== false && !off();
/** 程序意外重启后什么都不记得，所以每次都整份给它。 */
const state = () => ({ items: on() ? all : [], wait: String(setting("wait") ?? "0.3") });

const connect = () =>
  (helper ??= program.start<{ of: string; id: string; button?: string }>("island", [], {
    message({ of, id, button }) {
      const found = all.find((a) => a.tool === of && a.id === id);
      if (!found) return;
      if (button === undefined) activity.press(found);
      else activity.pressButton(found, button);
    },
    end: () => (helper = undefined),
    keep: true,
    first: state,
  }));
/** 没有事的时候连程序都不开。 */
async function show(): Promise<void> {
  const now = state();
  if (!now.items.length && !helper) return;
  await (await connect()).send(now);
}
tool({
  open: {
    async run() {
      await off.ready;
      if (!on()) return toast(say("刘海岛关着", "The notch island is off"), true);
      if (!all.length) return toast(say("现在没有正在忙的事", "Nothing’s going on right now"));
      await show();
      await (await connect()).send({ toggle: true });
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
    void show();
  });
  // 关掉、改了停多久，马上算数
  void off.ready.then(() => effect(() => { state(); void show(); }));
});
