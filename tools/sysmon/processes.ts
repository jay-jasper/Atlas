// 最忙的进程：界面开着时每三秒看一次，关了就停。
import { program } from "atlas-sdk";
import { cleanup, signal } from "nsh";

export interface Process {
  pid: number;
  started: string;
  cpu: number;
  memory: number;
  mine: boolean;
  name: string;
  app: string;
  icon: string;
}
export const nameOf = (p: Process) => (p.app && p.app !== p.name ? `${p.name}（${p.app}）` : p.name);
export const sorted = (all: Process[], byMemory: boolean) => [...all].sort((a, b) => (byMemory ? b.memory - a.memory : b.cpu - a.cpu));

export function busiest() {
  const all = signal<Process[] | null>(null);
  const problem = signal("");
  const load = async () => {
    try {
      all.set(await program.json<Process[]>("sysmon", ["processes"], { seconds: 15 }));
      problem.set("");
    } catch (error) {
      problem.set(error instanceof Error ? error.message : String(error));
    }
  };
  void load();
  const timer = setInterval(() => void load(), 3000);
  cleanup(() => clearInterval(timer));
  return { all: () => all(), problem: () => problem(), load };
}
