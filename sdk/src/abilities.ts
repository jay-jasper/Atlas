// 能力：有参数、有返回的事，给外面的 AI 和“连着做”用。清单 `abilities` 里写有哪几项，这里写怎么做。
import { host } from "nsh";
import { call, post, settingsReady } from "./host";

/** 一次能力收到的。已经照清单查过，没填的补上了默认的。 */
// biome-ignore lint: 参数的样子写在清单里，这里不重复写一遍
export type AbilityInput = Record<string, any>;
/** 正在做的这一次。 */
export interface AbilityRun {
  /** 对方不要了，或者做得太久，会叫一次。拿来停掉做到一半的活。 */
  onStop(stop: () => void): void;
  readonly stopped: boolean;
}
/** 返回的要能写成 JSON，最多 256 KB。出错就抛，对方看到那句话。 */
export type AbilityDoes = (input: AbilityInput, run: AbilityRun) => unknown;
/** 清单里写了 `labels` 的，`label` 把参数说成用户看得懂的一句，例如把编号换成标题；写在 Atlas 问用户的小窗里。 */
export type AbilityWork = AbilityDoes | { run: AbilityDoes; label: (input: AbilityInput) => string | undefined | Promise<string | undefined> };

interface Asked { id: number; ability: string; input: AbilityInput; label: boolean }
let known: Record<string, AbilityWork> | undefined;
let others: AbilityOther | undefined;
/** 叫得早，工具还没登记完的。 */
let early: Asked[] = [];
const running = new Map<number, () => void>();

async function go({ id, ability, input, label }: Asked): Promise<void> {
  const work = known![ability] ?? (others && ((given: AbilityInput, run: AbilityRun) => others!(ability, given, run)));
  const stops: (() => void)[] = [];
  let stopped = false;
  running.set(id, () => {
    stopped = true;
    for (const stop of stops) stop();
  });
  const done = (result: object) => post("abilities.done", { id, ...result });
  try {
    await settingsReady();
    if (!work) throw new Error(`Unknown ability: ${ability}`);
    if (label) return done({ value: (typeof work === "object" && (await work.label(input))) || null });
    const value = await (typeof work === "object" ? work.run : work)(input, { onStop: (stop) => (stopped ? stop() : void stops.push(stop)), get stopped() { return stopped; } });
    // 用 `call`：写不成 JSON 的，这里才接得住
    await call("abilities.done", { id, value: value ?? null });
  } catch (error) {
    done({ failed: error instanceof Error ? error.message : String(error) });
  } finally {
    running.delete(id);
  }
}
host.on("ability", (data) => {
  const asked = data as unknown as Asked;
  if (known) void go(asked);
  else early.push(asked);
});
host.on("abilityStop", (data) => {
  const { id } = data as { id: number };
  early = early.filter((one) => one.id !== id);
  running.get(id)?.();
});

/** 一个参数，和清单里的写法一样。没写 `default`、也没写 `optional` 的必须给。 */
export interface AbilityField {
  type: "text" | "number" | "switch" | "choice" | "file" | "files" | "list";
  /** 给 AI 看。 */
  describe?: string;
  /** 给用户看，按语言写，例如 `{ zh: "标题", en: "Title" }`。 */
  title?: Record<string, string>;
  optional?: boolean;
  default?: unknown;
  min?: number;
  max?: number;
  options?: string[];
}
/** 运行时加的一项，和清单 `abilities` 里的写法一样。 */
export interface AbilityInfo {
  /** 小写字母、数字和 `-`，不能和清单里的重。 */
  id: string;
  title: Record<string, string>;
  describe: string;
  effect: "read" | "add" | "change" | "send";
  private?: boolean;
  input?: Record<string, AbilityField>;
  output?: Record<string, unknown>;
}
/** 清单里没有的那些怎么做。 */
export type AbilityOther = (ability: string, input: AbilityInput, run: AbilityRun) => unknown;

/**
 * 登记清单 `abilities` 里的每一项怎么做，和 `tool(…)` 写在一起，只调用一次。用了 `abilities.set` 的再给 `other`。
 * 做的时候不算用户在用你的工具：不能弹窗、问用户、打开窗口、用 `ai.ask`，没给的权限也不会弹出来问。
 */
export function abilities(all: Record<string, AbilityWork>, other?: AbilityOther): void {
  known = all;
  others = other;
  for (const one of early.splice(0)) void go(one);
}
/**
 * 清单以外再加几项，例如用户自己的一条脚本。每次给全部，换掉上次加的；Atlas 会记住，重开不用再加。
 * 只有用户刚用过你的工具才行，返回加上了没有。加上也还是关着的，要用户在“AI”页打开。连清单里的一共最多 12 项。
 */
abilities.set = (all: AbilityInfo[]): Promise<boolean> => call<boolean>("abilities.set", { abilities: all });
