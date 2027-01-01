// 到点做一件事。工具平时不用开着，Atlas 到点叫醒它，做完就停。
import { host } from "nsh";
import { post } from "./host";

type Run = () => unknown;
const runs = new Map<string, Run>();
/** 叫醒得早，工具还没登记完的。 */
const early = new Set<string>();

async function go(id: string): Promise<void> {
  const run = runs.get(id);
  if (!run) return void early.add(id);
  try {
    await run();
  } catch (error) {
    console.error(error); // 用户没在用它，不弹出来说
  }
  post("schedule.done");
}
host.on("schedule", (data) => void go((data as { id: string }).id));

/**
 * 定时做事，不用一直开着：清单里写 `schedule` 权限，不写 `background`。写在 `tool(…)` 的 `start` 里，每次启动都登记一遍，原来的时间不会变。
 * 到点时电脑睡着，醒来补一次。
 */
export const schedule = {
  /** 每隔几分钟一次，最短一分钟。第一次登记时、每次打开 Atlas 时马上做一次。 */
  every: (id: string, { minutes }: { minutes: number }) => post("schedule.set", { id, minutes }),
  /** 到那一刻做一次。已经过了的不算：那时 Atlas 没开就错过了，要补的话启动时自己看一眼。 */
  at: (id: string, time: Date | number) => post("schedule.set", { id, at: Number(time) }),
  /** 不要了。 */
  cancel: (id: string) => post("schedule.set", { id }),
  /**
   * 到点做什么。要等的都 `await` 完再返回：返回以后，用户又没在用，工具就停了，下次重新启动，内存里什么都不留。
   * 最多做十五分钟。
   */
  on(id: string, run: Run): void {
    runs.set(id, run);
    if (early.delete(id)) void go(id);
  },
};
