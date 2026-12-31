// 包里自带的本地程序，放在 `bin/<系统>-<架构>/`，脚本放 `bin/any/`。要 `program`。
// 程序在工具自己的数据文件夹里运行，也能从环境变量 `ATLAS_DATA` 读到它在哪。
// 一直开着的程序，标准输入关了就要退出，不然 Atlas 退出以后它还在。
import { host } from "nsh";
import { call, post, say, setProblem } from "./host";

export interface Ran {
  /** 0 是成功；被停掉的是 -1。 */
  code: number;
  out: string;
  err: string;
}
export interface RunOptions {
  /** 从标准输入给它的文字。 */
  input?: string;
  /** 最多等几秒，默认十分钟。 */
  seconds?: number;
}
export interface Ended {
  code: number;
  err: string;
}
export interface Running {
  /** 给它一行。对象会写成 JSON。 */
  send: (message: unknown) => Promise<boolean>;
  stop: () => Promise<void>;
}
interface Live {
  onLine: (line: string) => void;
  onEnd: (ended: Ended) => void;
}

const live = new Map<number, Live>();
/** 程序说"access"，就是系统还没让 Atlas 控制别的应用。带用户去开，卡片上也写明。`input.show` 也用它。 */
export const needAccess = () => {
  setProblem(say("要在“系统设置 › 隐私与安全性”里允许 Atlas 控制这台电脑", "Allow Atlas to control this Mac in System Settings › Privacy & Security"));
  post("ui.guide");
};
/** 能力程序说系统让不让 Atlas 控制电脑：没让就带用户去开，开了就去掉卡片上那句。 */
export const heardAccess = ({ access }: { access: boolean }) => (access ? setProblem(null) : needAccess());
/** 程序说得比回答先到的几行。 */
const early = new Map<number, (() => void)[]>();
const give = (id: number, use: (one: Live) => void) => {
  const one = live.get(id);
  if (one) use(one);
  else early.set(id, [...(early.get(id) ?? []), () => live.get(id) && use(live.get(id)!)]);
};
// 一加载就听：等到画界面时才听，那个界面一关，订阅会跟着停，之后程序说的都收不到。
host.on("program.line", (data) => {
  const { id, line } = data as unknown as { id: number; line: string };
  give(id, (one) => one.onLine(line));
});
host.on("program.end", (data) => {
  const { id, ...ended } = data as unknown as { id: number } & Ended;
  give(id, (one) => {
    live.delete(id);
    one.onEnd(ended);
  });
});

async function open(name: string, args: string[], one: Live): Promise<number> {
  const id = await call<number>("program.start", { name, args });
  live.set(id, one);
  for (const say of early.get(id) ?? []) say();
  early.delete(id);
  return id;
}

export const program = {
  /** 跑一次，等它做完。 */
  run: (name: string, args: string[] = [], options: RunOptions = {}) => call<Ran>("program.run", { name, args, ...options }),
  /** 跑一次，结果是 JSON。没成功就抛错，内容是它写在标准错误里的话。 */
  async json<T>(name: string, args: string[] = [], options: RunOptions = {}): Promise<T> {
    const { code, out, err } = await program.run(name, args, options);
    if (code !== 0 && err.trim() === "access") {
      needAccess();
      throw new Error(say("还没有权限", "Not allowed yet"));
    }
    if (code !== 0) throw new Error(err.trim() || `code ${code}`);
    return JSON.parse(out) as T;
  },
  /** 一直开着，每行一个 JSON。`keep` 是意外退出就重新启动，一分钟内最多三次。重启后的程序什么都不记得：`first` 是每次启动先对它说的，例如现在的设置。 */
  async start<T>(name: string, args: string[], on: { message: (message: T) => void; end?: (ended: Ended) => void; keep?: boolean; first?: () => object | undefined }): Promise<Running> {
    let recent: number[] = [];
    let id = 0;
    const send = (message: unknown) => call<boolean>("program.write", { id, text: `${typeof message === "string" ? message : JSON.stringify(message)}\n` });
    const greet = async () => {
      const words = on.first?.();
      if (words) await send(words);
    };
    const one: Live = {
      onLine(line) {
        if (!line.trim()) return;
        let message: T;
        try {
          message = JSON.parse(line) as T;
        } catch {
          return console.log(line); // 不是 JSON 的当日志
        }
        const access = (message as { access?: boolean } | null)?.access;
        if (access === undefined) return on.message(message);
        if (access) setProblem(null);
        else needAccess();
      },
      onEnd(ended) {
        if (ended.err.trim() === "access") needAccess();
        recent = [...recent.filter((at) => Date.now() - at < 60_000), Date.now()];
        if (on.keep && recent.length <= 3) void open(name, args, one).then((next) => { id = next; return greet(); }).catch(() => on.end?.(ended));
        else on.end?.(ended);
      },
    };
    id = await open(name, args, one);
    await greet();
    return {
      send,
      async stop() {
        live.delete(id);
        await call("program.stop", { id });
      },
    };
  },
};
