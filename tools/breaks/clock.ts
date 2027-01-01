// 什么时候该歇：连着用了多久、预告、正在歇。只算，不碰屏幕，好测。时间都是秒。
export interface Clock {
  /** 连着用了多久；离开够久就归零。 */
  worked: number;
  last: number;
  /** 从什么时候开始预告、开始休息。 */
  warned?: number;
  resting?: number;
  /** 该歇了，但是在开会、录屏、专注，先等着。 */
  held?: boolean;
}
export interface Rules {
  on: boolean;
  every: number;
  length: number;
  /** 计时工具里正在专注，它自己会安排休息。 */
  focusing: boolean;
}
/** 预告多久。 */
export const WARN = 20;
export const fresh = (now: number): Clock => ({ worked: 0, last: now });
/** 还有几分钟；关着是 -1。 */
export const left = (clock: Clock, rules: Rules) => (rules.on && clock.resting === undefined ? Math.max(0, Math.floor((rules.every - clock.worked) / 60)) : -1);

/** 看一眼。`rest` 是现在就歇，`over` 是歇够了。`busy` 只在快要打断用户时才问。 */
export async function tick(clock: Clock, rules: Rules, now: number, idle: number, busy: () => Promise<boolean>): Promise<"rest" | "over" | undefined> {
  const step = now - clock.last;
  clock.last = now;
  if (clock.resting !== undefined) return now - clock.resting >= rules.length ? "over" : undefined;
  if (!rules.on) return undefined;
  // 睡过、离开过一次休息那么久，就当歇过了
  if (step > 60 || idle > Math.max(rules.length, 120)) {
    clock.worked = 0;
    clock.warned = undefined;
    clock.held = false;
    return undefined;
  }
  if (idle < 60) clock.worked += step;
  if (clock.warned === undefined && clock.worked < rules.every) return undefined;
  // 预告的时候开始开会了，也不打断，一分钟以后再说
  if (rules.focusing || (await busy())) {
    clock.warned = undefined;
    clock.worked = rules.every - 60;
    clock.held = true;
    return undefined;
  }
  // 问的时候用户按了推迟
  if (clock.warned === undefined && clock.worked < rules.every) return undefined;
  clock.held = false;
  clock.warned ??= now;
  return now - clock.warned >= WARN ? "rest" : undefined;
}
