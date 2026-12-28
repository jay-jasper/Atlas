// 一直开着的本地程序：开、关、说话。程序自己退了，这边也知道。
import { program, type Running, toast } from "atlas-sdk";
import { signal } from "nsh";

export function helper<M = object>(name: string, message: (m: M) => void = () => {}) {
  const on = signal(false);
  let now: Promise<Running> | undefined;
  return {
    on: () => on(),
    /** 没开就先开。 */
    async send(m: unknown): Promise<void> {
      now ??= program.start<M & { problem?: string }>(name, ["stay"], {
        message: (m) => (m.problem ? toast(m.problem, true) : message(m)),
        end({ err }) {
          now = undefined;
          on.set(false);
          if (err.trim()) toast(err.trim(), true);
        },
      });
      try {
        await (await now).send(m);
        on.set(true);
      } catch (error) {
        now = undefined;
        throw error;
      }
    },
    async stop(): Promise<void> {
      const old = now;
      now = undefined;
      on.set(false);
      await (await old)?.stop();
    },
  };
}
