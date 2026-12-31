// 听着电脑上的变化。用得着才听，用不着马上关；自动化和场景共用。
import { apps, system, why } from "atlas-sdk";
import type { State } from "./only";

export interface Ear {
  id: string;
  open: (ended: (why: string) => void) => (() => void) | Promise<() => void>;
}
/** 返回的叫一次就照 `wanted` 对一遍：多的关掉，少的打开。 */
export function follow(wanted: () => Ear[], trouble: (text: string) => void): () => void {
  const on = new Map<string, { gone: boolean; stop?: () => void }>();
  return () => {
    const all = wanted();
    for (const [id, one] of on) {
      if (all.some((ear) => ear.id === id)) continue;
      on.delete(id);
      one.gone = true;
      one.stop?.();
    }
    for (const ear of all) {
      if (on.has(ear.id)) continue;
      const one: { gone: boolean; stop?: () => void } = { gone: false };
      on.set(ear.id, one);
      // 听不下去了就空出来，下次对的时候再开
      const lost = (text: string) => { if (on.get(ear.id) === one) on.delete(ear.id); if (!one.gone) trouble(text); one.gone = true; };
      void (async () => ear.open((code) => lost(why(code))))().then((stop) => { if (one.gone) stop(); else one.stop = stop; }, (error: Error) => lost(error.message));
    }
  };
}
/** 隔几秒做一次。 */
export const every = (seconds: number, run: () => unknown) => () => {
  const timer = setInterval(run, seconds * 1000);
  return () => clearInterval(timer);
};

/** 电脑现在的情形，只问用得着的几样。读不到的是 `null`，不猜。 */
export async function situation(kinds: string[]): Promise<State> {
  const needs = (...some: string[]) => some.some((kind) => kinds.includes(kind));
  const [around, battery, open] = await Promise.all([
    needs("display", "network") ? system.connected().catch(() => null) : null,
    needs("power") ? system.battery().then((now) => ({ plugged: now?.plugged ?? true }), () => null) : null, // 没有电池的一直插着
    needs("front", "running") ? apps.running({ all: true }).catch(() => null) : null,
  ]);
  return { plugged: battery?.plugged ?? null, displays: around?.displays ?? null, network: around?.network ?? null, front: open?.find((app) => app.front)?.id ?? null, running: open?.map((app) => app.id) ?? null };
}
