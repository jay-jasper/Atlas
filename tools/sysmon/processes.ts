// 最忙的程序：一个应用的进程合成一行。有界面在看时，取样程序每三秒给一次。
import { program, say, toast } from "atlas-sdk";
import { computed, signal } from "nsh";
import { icons, listing, problem as stopped, refresh, watch } from "./sampler";

export interface Process {
  pid: number;
  started: string;
  cpu: number;
  memory: number;
  mine: boolean;
  name: string;
  /** 替哪个应用干活，是它的进程号；0 是不属于应用。 */
  app: number;
}
export interface App {
  pid: number;
  started: string;
  mine: boolean;
  name: string;
  icon: string;
}
/** 要结束的东西。应用走正常的退出，它能问要不要保存。 */
export interface Target {
  pid: number;
  started: string;
  name: string;
  app: boolean;
  /** 一共几个进程。 */
  count: number;
}
export interface Row extends Target {
  id: string;
  cpu: number;
  memory: number;
  mine: boolean;
  icon: string;
  /** 从忙到闲。 */
  parts: Process[];
}

export function merge(all: Process[], apps: App[], pictures: Record<string, string> = {}): Row[] {
  const known = new Map(apps.map((app) => [app.pid, app]));
  const groups = new Map<string, Process[]>();
  for (const one of all) {
    const id = known.has(one.app) ? `app ${one.app}` : `${one.pid} ${one.started}`;
    groups.set(id, [...(groups.get(id) ?? []), one]);
  }
  return [...groups].map(([id, parts]) => {
    const first = parts[0]!;
    const app = id.startsWith("app ") ? known.get(first.app) : undefined;
    const sum = (of: (p: Process) => number) => parts.reduce((total, p) => total + of(p), 0);
    return {
      id: app ? `${id} ${app.started}` : id, pid: (app ?? first).pid, started: (app ?? first).started, name: app?.name || first.name, mine: (app ?? first).mine,
      app: Boolean(app), count: parts.length, cpu: sum((p) => p.cpu), memory: sum((p) => p.memory), icon: app ? (pictures[app.icon] ?? "") : "", parts: parts.sort((a, b) => b.cpu - a.cpu),
    };
  });
}
export const sorted = <T extends { cpu: number; memory: number }>(all: T[], byMemory: boolean) => [...all].sort((a, b) => (byMemory ? b.memory - a.memory : b.cpu - a.cpu));
export const single = (one: Process): Target => ({ pid: one.pid, started: one.started, name: one.name, app: false, count: 1 });

const rows = computed(() => {
  const now = listing();
  return now?.programs ? merge(now.programs, now.apps ?? [], icons()) : null;
});
/** 界面开着时才列。 */
export function busiest() {
  watch("list");
  return { all: () => rows(), problem: () => listing()?.failed ?? (rows() ? "" : stopped()) };
}

/** 按钮上怎么写。 */
export const endTitle = (one: Target) => (one.app ? say(`结束整个 ${one.name}`, `Quit all of ${one.name}`) : say(`结束 ${one.name}`, `End ${one.name}`));
/** 请它结束，返回它是不是没了。 */
export const end = (one: Target, force: boolean) => program.json<boolean>("sysmon", [one.app ? "quit" : "end", String(one.pid), one.started, ...(force ? ["force"] : [])], { seconds: 10 });

/** 结束分两步：先请它退出；不肯退，再问要不要强制。大窗口和小窗共用。 */
export function useEnding() {
  const now = signal<{ one: Target; step: "ask" | "wait" | "force" } | null>(null);
  return {
    now: () => now(),
    ask: (one: Target) => now.set({ one, step: "ask" }),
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
