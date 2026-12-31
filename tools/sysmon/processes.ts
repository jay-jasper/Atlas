// 最忙的程序：一个应用的进程合成一行。有界面在看时，Atlas 每三秒给一次。
import { files, processes, say, toast } from "atlas-sdk";
import { signal } from "nsh";
import { type Process, type Row, type Target } from "./rows";
import { listing, problem as stopped, refresh, rows, watch } from "./sampler";

export { type App, merge, type Process, type Row, sorted, type Target } from "./rows";

export const single = (one: Process): Target => ({ pid: one.pid, started: one.started, name: one.name, app: false, count: 1 });

/** 界面开着时才列。 */
export function busiest() {
  watch("list");
  return { all: () => rows(), problem: () => listing()?.failed ?? (rows() ? "" : stopped()) };
}

/** 按钮上怎么写。 */
export const endTitle = (one: Target) => (one.app ? say(`结束整个 ${one.name}`, `Quit all of ${one.name}`) : say(`结束 ${one.name}`, `End ${one.name}`));
/** 请它结束，返回它是不是没了。 */
export const end = (one: Target, force: boolean) => processes.quit(one, force);

/** 结束分两步：先请它退出；不肯退，再问要不要强制。大窗口和小窗共用。 */
export function useEnding() {
  /** `blunt` 是用户一上来就要强制的，没有先请它退。 */
  const now = signal<{ one: Target; step: "ask" | "wait" | "force"; blunt?: boolean } | null>(null);
  return {
    now: () => now(),
    ask: (one: Target) => now.set({ one, step: "ask" }),
    force: (one: Target) => now.set({ one, step: "force", blunt: true }),
    cancel: () => now.set(null),
    async go() {
      const asked = now();
      if (!asked || asked.step === "wait") return;
      const { one, step } = asked;
      now.set({ one, step: "wait" });
      try {
        const done = await end(one, step === "force");
        if (done) toast(say(`${one.name} 已结束`, `${one.name} ended`));
        else if (step === "force") toast(say("还是没能结束它", "It’s still running"), true);
        now.set(done || step === "force" ? null : { one, step: "force" });
      } catch (error) {
        now.set(null);
        throw error;
      }
      refresh();
    },
  };
}
export type Endings = ReturnType<typeof useEnding>;
/** 在访达里显示：是应用就显示应用，不是就显示那个程序。 */
export async function reveal(one: Target): Promise<void> {
  const path = (await processes.list({ near: [one.pid] })).find((p) => p.pid === one.pid && p.started === one.started)?.path ?? "";
  const place = one.app ? /^.*?\.app(?=\/)/.exec(path)?.[0] : /^(.*\.app)\/Contents\/MacOS\/[^/]+$/.exec(path)?.[1];
  if (!path || !(await files.reveal(place ?? path))) throw new Error(say("它已经不在了", "It’s no longer running"));
}
