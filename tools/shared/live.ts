// 设置改了就告诉一直开着的程序。暂停时把 `on` 设成 `false`，程序自己还原。关着的时候不开程序，不白占内存。
import { program, type Running, say, toast } from "atlas-sdk";
import { signal } from "nsh";
import { saved } from "./saved";

export function live<T extends { on: boolean }, M = Record<string, never>>(name: string, first: T, message: (message: M) => void = () => {}) {
  const state = saved<T>("options", first);
  const problem = signal("");
  let helper: Promise<Running> | undefined;
  const all = (): T => ({ ...first, ...state() });
  /** 没开就开，一开就先说一遍现在的设置。 */
  const open = () => {
    if (helper) return helper;
    problem.set("");
    const mine = program.start<M & { problem?: string }>(name, ["stay"], {
      message(m) {
        if (m.problem) toast(m.problem, true);
        else message(m);
      },
      end({ err }) {
        helper = undefined;
        problem.set(err.trim() || say("停了", "Stopped"));
      },
      keep: true,
      first: all,
    });
    mine.catch(() => { if (helper === mine) helper = undefined; }); // 没启动起来，下次再试
    return (helper = mine);
  };
  return {
    /** 现在的设置；程序更新以后多出来的用默认的。 */
    now: all,
    problem: () => problem(),
    async start() {
      await state.ready;
      if (all().on) await open();
    },
    send: async (m: unknown) => (await open()).send(m),
    async change(next: Partial<T>) {
      await state.set({ ...first, ...state(), ...next });
      // 开过的留着，关掉时它才能把改过的还原；刚开的已经听过设置了
      if (helper) await (await helper).send(all());
      else if (all().on) await open();
    },
  };
}
