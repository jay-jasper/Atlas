// 一个应用的进程合成一行。
export interface Process {
  pid: number;
  started: string;
  cpu: number;
  memory: number;
  mine: boolean;
  name: string;
  /** 替哪个应用干活，是它的进程号；0 是不属于应用。 */
  app: number;
  /** 每秒往磁盘写多少。 */
  write?: number;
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
  write: number;
  icon: string;
  /** 图标的编号，存下来用；没有图标的是空的。 */
  face: string;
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
      app: Boolean(app), count: parts.length, cpu: sum((p) => p.cpu), memory: sum((p) => p.memory), write: sum((p) => p.write ?? 0), face: app?.icon ?? "", icon: app ? (pictures[app.icon] ?? "") : "", parts: parts.sort((a, b) => b.cpu - a.cpu),
    };
  });
}
export const sorted = <T extends { cpu: number; memory: number }>(all: T[], byMemory: boolean) => [...all].sort((a, b) => (byMemory ? b.memory - a.memory : b.cpu - a.cpu));
