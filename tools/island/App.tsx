import { activity, program, type Running, say, setting, type Shown, toast, tool } from "atlas-sdk";
import { saved } from "../shared/saved";

let all: Shown[] = [];
let helper: Promise<Running> | undefined;
const off = saved("off", false);
const on = () => setting<boolean>("on") !== false && !off();

/** 没有事的时候连程序都不开。 */
async function show(): Promise<void> {
  const items = on() ? all : [];
  if (!items.length && !helper) return;
  helper ??= program.start<{ of: string; id: string }>("island", [], {
    message({ of, id }) {
      const found = all.find((a) => a.tool === of && a.id === id);
      if (found) activity.press(found);
    },
    end: () => (helper = undefined),
  });
  await (await helper).send({ items });
}
tool({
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
  void off.ready.then(show);
});
