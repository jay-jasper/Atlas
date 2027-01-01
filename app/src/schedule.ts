// 工具定的时间：每隔多久一次，或者哪一刻。工具停着也算数，到点叫醒它。
import { toolOf } from "./tools";

interface Plan {
  /** 隔多少毫秒；只有一次的没有。 */
  every?: number;
  /** 下一次是什么时候。 */
  at: number;
}
/** `minutes`、`at` 都没写是不要了。 */
export interface Planned {
  id: string;
  minutes?: number;
  at?: number;
}

const MINUTE = 60_000;
/** 最多隔这么久看一眼钟：电脑睡着时定时器不走。 */
const LOOK_MS = 60_000;
/** 一个工具最多定这么多个。 */
const MOST = 50;
const plans = new Map<string, Map<string, Plan>>();
let timer: ReturnType<typeof setTimeout> | undefined;
let wake: (tool: string, id: string) => void = () => {};

/** 到点了叫谁。 */
export const onDue = (run: typeof wake) => void (wake = run);
export const planned = (tool: string) => plans.has(tool);

export function plan(tool: string, { id, minutes, at }: Planned, now = Date.now()): void {
  const mine = plans.get(tool) ?? new Map<string, Plan>();
  const old = mine.get(id);
  if (typeof minutes === "number" && Number.isFinite(minutes)) {
    const every = Math.max(1, minutes) * MINUTE;
    // 每次叫醒都会重新登记一遍，原来的时间不动；第一次登记马上做一次
    if (old || mine.size < MOST) mine.set(id, { every, at: old?.every ? Math.min(old.at, now + every) : now });
  } else if (typeof at === "number" && at > now) {
    if (old || mine.size < MOST) mine.set(id, { at });
  } else mine.delete(id);
  if (mine.size) plans.set(tool, mine);
  else plans.delete(tool);
  next(now);
}

export function unplan(tool: string): void {
  plans.delete(tool);
}

function next(now: number): void {
  clearTimeout(timer);
  const first = Math.min(...[...plans.values()].flatMap((mine) => [...mine.values()].map((one) => one.at)));
  if (Number.isFinite(first)) timer = setTimeout(due, Math.min(LOOK_MS, Math.max(0, first - now)));
}

/** 到点的都叫一声。错过几次的只补一次。 */
export function due(now = Date.now()): void {
  for (const [tool, mine] of plans) {
    if (!toolOf(tool)?.enabled) {
      plans.delete(tool);
      continue;
    }
    for (const [id, one] of mine) {
      if (one.at > now) continue;
      if (one.every) one.at = now + one.every;
      else mine.delete(id);
      wake(tool, id);
    }
    if (!mine.size) plans.delete(tool);
  }
  next(now);
}
