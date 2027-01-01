// 正在放什么、放到哪了，和按下去的几件事。面板、小窗、菜单栏、刘海岛都看这一份。
import { media, perform, say, setProblem, why } from "atlas-sdk";
import { signal } from "nsh";
import type { Now } from "./song";

export const now = signal<Now | null>(null);
/** 听不到了是为什么；好着是空的。 */
export const trouble = signal("");
/** 界面开着时隔半秒走一下，进度才会动。 */
export const tick = signal(Date.now());
export const playing = () => (now()?.rate ?? 0) > 0;
export const position = () => {
  const n = now();
  if (!n || n.at == null) return 0;
  const at = n.at + (playing() && n.when ? Math.max(0, tick() / 1000 - n.when) * n.rate! : 0);
  return n.length ? Math.min(at, n.length) : at;
};
export const appName = () => now()?.from?.name ?? say("未知应用", "an unknown app");

let hearing: Promise<unknown> | undefined;
let heard: () => void = () => {};
/** 换歌、暂停了告诉谁。 */
export const onHeard = (run: () => void) => void (heard = run);
const lost = (text: string) => { hearing = undefined; trouble.set(text || say("未能获取播放状态", "Couldn’t read what’s playing")); setProblem(trouble()); };
/** 封面没换时不会再说一遍，接着用原来的。 */
export const connect = () =>
  (hearing ??= media.onNow((next) => {
    now.set(next.none ? next : { ...next, cover: next.cover ?? now()?.cover, thumb: next.thumb ?? now()?.thumb });
    trouble.set("");
    setProblem(null);
    heard();
  }, (code) => lost(why(code))).catch((error: Error) => lost(error.message)));
export const press = (what: "toggle" | "next" | "previous") => () => perform(() => media.press(what));

let later: ReturnType<typeof setTimeout> | undefined;
/** 先让界面跳过去；拖的时候只在停下来时发一次。 */
export function seek(at: number): void {
  now.set({ ...now()!, at, when: Date.now() / 1000 });
  clearTimeout(later);
  later = setTimeout(() => perform(() => media.seek(at)), 200);
}
