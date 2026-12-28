// 设置改了就告诉一直开着的程序。暂停时把 `on` 设成 `false`，程序自己还原。
import { program, type Running, say, toast } from "atlas-sdk";
import { signal } from "nsh";
import { saved } from "./saved";

export function live<T extends { on: boolean }, M = Record<string, never>>(name: string, first: T, message: (message: M) => void = () => {}) {
  const state = saved<T>("options", first);
  const problem = signal("");
  let helper: Running | undefined;
  return {
    /** 现在的设置；程序更新以后多出来的用默认的。 */
    now: (): T => ({ ...first, ...state() }),
    problem: () => problem(),
    async start() {
      await state.ready;
      helper = await program.start<M & { problem?: string }>(name, ["stay"], {
        message(m) {
          if (m.problem) toast(m.problem, true);
          else message(m);
        },
        end: ({ err }) => problem.set(err.trim() || say("停了", "Stopped")),
        keep: true,
      });
      await helper.send({ ...first, ...state() });
    },
    send: (m: unknown) => helper?.send(m),
    async change(next: Partial<T>) {
      await state.set({ ...first, ...state(), ...next });
      await helper?.send({ ...first, ...state() });
    },
  };
}
