// 场景该换成哪个、要改什么、哪些能还原。只判断，不碰电脑。
import { say } from "atlas-sdk";
import { inTime, type Only, type State } from "./only";
import type { Condition, Scene } from "./scenes";

/** 现在的场景改了什么，原来是什么。存在库里，中途断了也还原得了。 */
export interface Kept {
  scene: string;
  was: Record<string, string>;
  put: Record<string, string>;
  /** 它打开的应用。 */
  opened: string[];
  close: boolean;
  asked: Record<string, string>;
}
export const NONE: Kept = { scene: "", was: {}, put: {}, opened: [], close: false, asked: {} };
export const same = (key: string, a?: string, b?: string) => (key === "volume" ? a !== undefined && b !== undefined && Math.abs(Number(a) - Number(b)) <= 1 : a === b);
export const alike = (a: Record<string, string>, b: Record<string, string>) => Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([key, value]) => b[key] === value);

/** 从一个场景到下一个（没有就是空的）要改什么。只还原没被人动过的：现在的值还是我们设的那个。`now` 里没有的是读不到。 */
export function plan(kept: Kept, next: Record<string, string>, now: Record<string, string | undefined>) {
  const [change, was, skipped]: [Record<string, string>, Record<string, string>, string[]] = [{}, {}, []];
  for (const [key, old] of Object.entries(kept.was)) {
    if (next[key] !== undefined) continue;
    if (!same(key, now[key], kept.put[key])) skipped.push(key);
    else if (!same(key, old, kept.put[key])) change[key] = old;
  }
  for (const [key, value] of Object.entries(next)) {
    const current = now[key];
    if (current === undefined) { skipped.push(key); continue; }
    // 上个场景也改了这一项、没被动过，原来的样子就接着传下去
    was[key] = kept.was[key] !== undefined && same(key, current, kept.put[key]) ? kept.was[key]! : current;
    if (!same(key, current, value)) change[key] = value;
  }
  return { change, was, skipped };
}

/** 对上了就说为什么。读不到的不算对上。 */
function because(c: Condition, state: State, at: Date, app: (id: string) => string): string | undefined {
  const wanted = c.on ?? true;
  switch (c.kind) {
    case "front": return state.front && c.apps?.includes(state.front) ? say(`正在使用 ${app(state.front)}`, `${app(state.front)} is in front`) : undefined;
    case "running": {
      const one = c.apps?.find((id) => state.running?.includes(id));
      return one ? say(`${app(one)} 正在运行`, `${app(one)} is running`) : undefined;
    }
    case "display": {
      if (!state.displays) return undefined;
      const on = state.displays.some((one) => !one.inside);
      return on !== wanted ? undefined : on ? say("已连接外接显示器", "an external display is connected") : say("未连接外接显示器", "no external display is connected");
    }
    case "power":
      if (state.plugged == null || state.plugged !== wanted) return undefined;
      return state.plugged ? say("已接通电源", "power is plugged in") : say("正在使用电池", "running on battery");
    case "network": return state.network && state.network === c.network ? say(`已连接 ${c.networkName ?? ""}`, `on ${c.networkName ?? "this network"}`) : undefined;
    case "time": return c.from && c.to && inTime(c as Only, at) ? say(`当前时间在 ${c.from} 到 ${c.to} 之间`, `it’s between ${c.from} and ${c.to}`) : undefined;
  }
}
/** 该用哪个，为什么。`manual` 空的是自动，`none` 是不用场景，别的是用户挑的那个。 */
export function pick(all: Scene[], manual: string, state: State, at: Date, app: (id: string) => string): { scene: Scene; why: string[] } | undefined {
  if (manual === "none") return undefined;
  const chosen = all.find((scene) => scene.id === manual);
  if (chosen) return { scene: chosen, why: [say("你手动选择了此场景", "you chose it")] };
  for (const scene of all) {
    if (!scene.on || !scene.conditions.length) continue;
    const reasons = scene.conditions.map((c) => because(c, state, at, app));
    if (scene.any ? reasons.some(Boolean) : reasons.every(Boolean)) return { scene, why: reasons.filter((one) => one !== undefined) };
  }
  return undefined;
}
