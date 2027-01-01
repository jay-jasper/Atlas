// 跑电脑上的命令和用户自己的脚本，不用自带程序。
import { call } from "./host";
import { type Job, job } from "./job";

export interface ShellDone {
  /** 0 是成功；被停掉的是 -1。 */
  code: number;
  /** 写了 `onOut` 的，这两项是空的。 */
  out: string;
  err: string;
}
export interface ShellOptions {
  /** 从标准输入给它的文字。 */
  input?: string;
  env?: Record<string, string>;
  /** 最多几秒，到了就停掉并抛 `limit`。不写就一直等。 */
  seconds?: number;
  /** 边跑边给。`error` 是标准错误里的。 */
  onOut?: (text: string, error: boolean) => void;
}
/** 用户的脚本文件，或者一段文字。文件第一行没写 `#!` 就看扩展名，文字看 `with`（默认 `sh`）。 */
export type Script = { file: string; /** 用户看过的那一版的指纹，被改过就不跑。 */ sha256?: string } | { text: string; with?: "sh" | "applescript" | "powershell" | "python" | "node" };

export interface EnvVar {
  name: string;
  /** 像密钥的没有，只写 `secret`。 */
  value?: string;
  secret?: true;
  /** 谁写的：`~/.zshrc:12`，`Atlas` 是用 `setEnv` 写的，空的是系统或别处来的。Windows 上是 `user`、`machine`。 */
  from: string;
  mine: boolean;
}
export interface EnvFolder {
  dir: string;
  there: boolean;
  /** 前面已经有过。 */
  twice: boolean;
  mine: boolean;
}
export interface EnvNow {
  /** 改动写在哪个文件；Windows 上是空的，写进当前用户的环境变量。 */
  file: string;
  vars: EnvVar[];
  path: EnvFolder[];
  /** 用 `setEnv` 去掉的变量和文件夹。 */
  unset: string[];
  drop: string[];
}
/** 一次改一件。`revert` 是变量恢复原来的；`front`、`back`、`drop` 是 PATH 里的文件夹放最前、放最后、去掉，`keep` 是去掉的放回来。 */
export type EnvChange = { set: { name: string; value: string } } | { unset: string } | { revert: string } | { front: string } | { back: string } | { drop: string } | { keep: string };

const start = (name: string, data: object, { onOut, ...options }: ShellOptions): Job<ShellDone> =>
  job<ShellDone>(name, { ...data, ...options, live: Boolean(onOut) }, {
    onSay: (what) => {
      const { out, err } = what as { out?: string; err?: string };
      onOut?.(out ?? err ?? "", err !== undefined);
    },
  });

export interface Shortcut {
  /** 改了名字也不变，存它。 */
  id: string;
  name: string;
}
/** 用户在“快捷指令”里做好的。只有 Mac。要 `shortcuts.run`。 */
export const shortcuts = {
  /** 全部列出来，照“快捷指令”里的顺序。 */
  list: () => call<Shortcut[]>("shortcuts.list"),
  /** 跑一个，可以交给它一段字或者几个文件。它给的是字才有 `text`。没有这个了抛 `gone`。 */
  run: (id: string, options: { text?: string; files?: string[]; /** 最多几秒，不写就一直等。 */ seconds?: number } = {}) => job<{ text: string | null }>("shortcuts.run", { id, ...options }),
};

export const shell = {
  /** 跑清单 `runs` 里的一条，`values` 是要填的空。要 `shell:命令`。没装这个命令抛 `gone`。 */
  run: (run: string, values: Record<string, string | string[]> = {}, options: ShellOptions = {}) => start("shell.run", { run, values }, options),
  /** 清单 `runs` 里这一条的命令装在哪；没装是 `null`。 */
  has: (run: string) => call<string | null>("shell.has", { run }),
  /** 跑用户自己的脚本，能做用户能做的任何事。要 `shell.script`；是文件的，还要能读它。 */
  script: (script: Script, options: ShellOptions & { args?: string[]; /** 在哪个文件夹里跑，默认是脚本旁边。 */ folder?: string } = {}) => start("shell.script", script, options),

  /** 新开一个终端会有的环境变量。Mac 上要把启动文件跑一遍，可能要一两秒。要 `shell.env`，下面几个也是。 */
  env: () => job<EnvNow>("shell.env", {}),
  /** 只写自己的那一段，先试跑、先备份。新开的终端才生效。 */
  setEnv: (change: EnvChange) => job<true>("shell.setEnv", { change }),
  /** 像密钥的，由 Atlas 在自己的小窗里给用户看。工具拿不到。 */
  showEnv: (name: string) => call("shell.showEnv", { name }),
  /** 由 Atlas 放进剪贴板，剪贴板历史不记。 */
  copyEnv: (name: string) => call("shell.copyEnv", { name }),
};
