// 记着的映射，和 F1、F2 现在是什么。
import { program, say, setting, toast } from "atlas-sdk";
import { signal } from "nsh";
import type { Chosen } from "../mouse/commands";
import type { Combo } from "../shared/keys";
import { saved } from "../shared/saved";

export interface Swap {
  /** 空的是所有应用。 */
  app: string;
  from: Combo;
  to: Combo;
}
/** 按住大写锁定再按哪个键，打开哪个应用：键码对应应用编号。 */
export const appOf = saved<Record<string, string>>("apps", {});
/** 按住大写锁定再按哪个键，运行别的工具的哪条命令。`null` 是选了要运行命令，还没挑是哪条。 */
export const runs = saved<Record<string, Chosen | null>>("runs", {});
export const swaps = saved<Swap[]>("swaps", []);

/** ⌘Q 或 ⌘W 有一个要防误按。 */
export const guards = () => [setting("quit"), setting("close")].some((how) => how === "hold" || how === "twice");
/** 松开以后多少毫秒内又按下算重复，0 是不滤。 */
export const echo = () => Number(setting("echo") ?? 0);

/** 每换一次加一，窗口照着重新读。 */
export const fnRound = signal(0);
export const readFn = () => program.json<boolean>("fnkey", ["read"], { seconds: 10 });
/** 不写 `want` 就换成另一样。 */
export async function setFn(want?: boolean): Promise<void> {
  if (want !== undefined && (await readFn()) === want) return fnRound.update((n) => n + 1);
  const on = await program.json<boolean>("fnkey", ["toggle"], { seconds: 10 });
  fnRound.update((n) => n + 1);
  toast(on ? say("F1、F2 现在是功能键，按住 fn 调亮度", "F1, F2 are function keys now. Hold fn for brightness") : say("F1、F2 现在调亮度和音量，按住 fn 才是功能键", "F1, F2 change brightness and volume now. Hold fn for function keys"));
}
/** 访达里的键：⌘X 剪切、⌘V 移过去，F2 改名。 */
export const finder = () => ({ cut: setting("cut") === true, rename: setting("rename") === true });
