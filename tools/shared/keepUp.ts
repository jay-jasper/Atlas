// 跟着设置开关一件一直听的事：要了才登记，变了就换，不要就停。
import { effect, signal, untracked } from "nsh";

type Open = (() => void) & { set?: (next: never) => Promise<unknown> };
/**
 * `wanted` 里读到的设置一变就重看一遍，空的是不要。`open` 登记，能 `set` 的就换设置，不能的停下重新登记；`gone` 是它自己停了。
 * 一件一件做，连着点开关也不会乱。
 */
export function keepUp<T>(wanted: () => T | null, open: (now: T, gone: () => void) => Promise<Open>): void {
  let live: Open | undefined;
  let was = "null";
  let last: Promise<unknown> = Promise.resolve();
  effect(() => {
    const next = wanted();
    const text = JSON.stringify(next);
    last = last.then(async () => {
      if (text === was) return;
      was = text;
      if (next && live?.set) return void (await live.set(next as never));
      live?.();
      live = undefined;
      if (!next) return;
      let [ended, opened] = [false, undefined as Open | undefined];
      opened = await open(next, () => {
        ended = true;
        if (live !== opened) return;
        [live, was] = [undefined, "null"];
      });
      if (ended) was = "null";
      else live = opened;
    }).catch((error: unknown) => {
      // 没登记上，下次设置变了再试
      was = "";
      console.warn(String(error));
    });
  });
}

/** ⌃⌥⌘⎋ 停掉以后，到开关都关好以前，不能照着还开着的又登记一遍。`run` 把开关都关掉，`off` 是都关好了没有。 */
export function halting(off: () => boolean) {
  const halted = signal(false);
  return {
    halted: () => halted(),
    async halt(run: () => Promise<unknown>): Promise<void> {
      if (halted()) return;
      halted.set(true);
      try {
        await run();
        // 存好了，新的设置还要一会儿才传回来
        for (let n = 0; n < 40 && !untracked(off); n++) await new Promise((done) => setTimeout(done, 50));
      } finally {
        halted.set(false);
      }
    },
  };
}
