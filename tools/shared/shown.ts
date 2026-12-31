// Atlas 替工具画在屏幕上的一样东西：打开、换样子、收起。用户自己收了、Atlas 那边停了，这里也知道。
import { type Showing, toast, why } from "atlas-sdk";
import { signal } from "nsh";

/** `open` 的 `ended`：没有代号就是用户自己收起的。 */
export function shown<T>(open: (look: T, ended: (code?: string) => void) => Promise<Showing<T>>) {
  const now = signal<Promise<Showing<T>> | null>(null);
  return {
    on: () => now() !== null,
    /** 没开就打开，开着就换成这样。没打开成会抛错，下次再试要重新来。 */
    async show(look: T): Promise<void> {
      const old = now();
      if (old) return void (await (await old).set(look));
      const gone = () => { if (now() === mine) now.set(null); };
      const mine = open(look, (code) => { gone(); if (code) toast(why(code), true); });
      now.set(mine);
      await mine.catch((error: unknown) => { gone(); throw error; });
    },
    async stop(): Promise<void> {
      const old = now();
      now.set(null);
      (await old?.catch(() => undefined))?.();
    },
  };
}
