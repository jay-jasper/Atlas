// 开着的时候看着什么时候该停：到时间、应用退了、下载完、拔了电源、电量低。都是有变化才动，平时不占什么。
import { apps, system } from "atlas-sdk";
import { look, Waiting } from "./downloads";
import type { Kept } from "./plan";

export type Why = "time" | "app" | "downloaded" | "stalled" | "nothing" | "folder" | "unplugged" | "battery" | "failed";
export interface Rules {
  screen: boolean;
  /** 用电池时，低于百分之几就停。 */
  least: number;
}
export interface Keeping {
  /** 改了设置，别的不变。 */
  change: (rules: Rules) => void;
  /** 换一个停的时刻。本来就不是定了时间的不理。 */
  move: (until: number) => void;
  stop: () => void;
}

/** 没办法保持就抛错；开着以后停了，叫 `ended`。 */
export async function keep(wanted: Kept, first: Rules, ended: (why: Why) => void): Promise<Keeping> {
  const stops: (() => void)[] = [];
  let [over, rules] = [false, first];
  let hold: (() => void) | undefined;
  const stop = () => {
    over = true;
    hold?.();
    for (const one of stops.splice(0)) one();
  };
  const end = (why: Why) => {
    if (over) return;
    stop();
    ended(why);
  };
  const every = (ms: number, run: () => void) => {
    const timer = setInterval(run, ms);
    stops.push(() => clearInterval(timer));
  };
  const take = async () => {
    const next = await system.awake({ screen: rules.screen }, () => end("failed"));
    if (over) return next();
    // 新的拿到了才放开旧的
    hold?.();
    hold = next;
  };
  let { until } = wanted;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const aim = () => { clearTimeout(timer); timer = setTimeout(() => end("time"), Math.max(0, until! - Date.now())); };
  try {
    if (wanted.downloads) {
      const waiting = new Waiting(await look().catch(() => { throw new Error("folder"); }), Date.now());
      if (waiting.none) throw new Error("nothing");
      every(5000, () => void look().then((found) => { const why = waiting.next(found, Date.now()); if (why) end(why); }, () => end("folder")));
    }
    await take();
  } catch (error) {
    stop();
    const why = (error as Error).message;
    throw why === "folder" || why === "nothing" ? new Error(why) : new Error("failed");
  }
  if (wanted.until) {
    // 电脑睡过一觉，定时器会晚，所以隔一会儿对一次表
    aim();
    stops.push(() => clearTimeout(timer));
    every(30_000, () => { if (Date.now() >= until!) end("time"); });
  }
  if (wanted.app) {
    const { pid } = wanted.app;
    stops.push(await apps.onChange(({ what, app }) => { if (what === "quit" && app.pid === pid) end("app"); }));
    // 选完到开始听之间退了的
    if (!(await apps.running({ all: true })).some((app) => app.pid === pid)) end("app");
  }
  stops.push(await system.onBattery((now) => {
    if (!now || now.plugged) return;
    if (wanted.plugged) end("unplugged");
    else if (now.percent < rules.least) end("battery");
  }));
  if (over) stop(); // 登记的时候就该停了
  return {
    stop,
    move(next) {
      if (over || until === undefined) return;
      until = next;
      aim();
    },
    change(next) {
      const screen = next.screen !== rules.screen;
      rules = next;
      if (screen) void take().catch(() => end("failed"));
      void system.battery().then((now) => { if (now && !now.plugged && now.percent < rules.least) end("battery"); });
    },
  };
}
