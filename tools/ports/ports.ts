// 从报错文字里找端口，按端口和名字筛。
export interface Listening {
  pid: number;
  started: string;
  user: string;
  mine: boolean;
  ports: number[];
  /** 局域网里别的机器也能连。 */
  everyone: boolean;
  name: string;
  command: string;
  folder: string;
  app: string;
  icon: string;
}

/** 文字里的端口：`:3000`、`port 3000`，或者就是一个数字。 */
export function portsIn(text: string): number[] {
  const found = [...text.matchAll(/(?:(?<!(?:^|[^\d.])\d{1,2}):|\bport[ :=]*|端口[ ：:]*)(\d{2,5})(?![\d.:])|^\s*(\d{2,5})\s*$/gi)].map((m) => Number(m[1] ?? m[2]));
  return [...new Set(found)].filter((port) => port > 0 && port < 65_536);
}
export function matches(one: Listening, query: string): boolean {
  const wanted = query.trim().toLowerCase().replace(/^:/, "");
  if (!wanted) return true;
  if (/^\d+$/.test(wanted)) return one.ports.some((port) => String(port).startsWith(wanted)) || String(one.pid) === wanted;
  return `${one.name} ${one.app} ${one.command} ${one.folder}`.toLowerCase().includes(wanted);
}
/** 开发时的端口排前面，系统的排后面。 */
export const sorted = (all: Listening[]) =>
  [...all].sort((a, b) => Number(b.mine) - Number(a.mine) || Number(isSystem(a)) - Number(isSystem(b)) || (a.ports[0] ?? 0) - (b.ports[0] ?? 0));
const isSystem = (one: Listening) => /^"?(\/(System|usr\/(libexec|sbin))\/|[a-z]:\\windows\\)/i.test(one.command);
/** 家目录写成 `~`；根目录说明不了什么，不写。 */
export const short = (folder: string) => (folder === "/" ? "" : folder.replace(/^(\/|[a-z]:\\)Users[\\/][^\\/]+/i, "~"));
