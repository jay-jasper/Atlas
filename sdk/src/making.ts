// 做新文件的几样共用的：结果放在哪、给回什么。
import type { JobOptions } from "./job";

/** 写好的一个文件，`path` 是真正在哪。 */
export interface MadeFile {
  path: string;
  size: number;
}
/** 结果默认放在原来的旁边，不用另要权限；有同名的加编号，绝不盖掉。先写临时的，做完才换成正式的名字，停下、出错都不留半成品。 */
export interface MakeOptions extends JobOptions {
  /** 名字后面加几个字，例如 ` 小`。 */
  add?: string;
}
/** 给 SDK 自己用：放在 `path` 旁边。 */
export const besideOf = (path: string, { add }: MakeOptions = {}) => ({ beside: path, add });
