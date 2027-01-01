// 压缩包：看里面、解开、打包。不用权限：只动工具已经能读的，结果放在旁边。
// 认得 zip、rar、7z、tar、gz、bz2、xz、zst、iso 等，单独压过的一个文件（`报告.csv.gz`）也行，分卷给第一卷。文件名自动认 GBK、Big5、日文、韩文。
import { type From, pathOf } from "./held";
import { type Job, job } from "./job";
import { besideOf, type MadeFile, type MakeOptions } from "./making";

export interface Packed {
  /** 带着在哪个文件夹里；文件夹自己的末尾有 `/`。 */
  name: string;
  /** 解开多大。单独压过的一个文件（`.bz2`、`.xz`）不解开不知道，是 -1。 */
  size: number;
  folder: boolean;
  /** 要密码才解得开。 */
  locked: boolean;
  /** 1970 年起的秒。 */
  time: number;
}
export const archive = {
  /** 里面有什么，不用密码。`count`、`size` 是全部的，`entries` 最多给 10 万项。 */
  list: (from: From) => job<{ entries: Packed[]; count: number; size: number }>("archive.list", { path: pathOf(from) }),
  /**
   * 解开，返回解到了哪：里面只有一样就是它，有好几样就放进一个文件夹。默认放在压缩包旁边，写 `to` 是放进那个文件夹（要能写它）。
   * `only` 是只要哪几项，写 `entries` 里的 `name`。要密码又没填、填得不对，都抛 `failed: password`。
   * 绝不写到外面去；大得不正常的抛 `limit: bomb`，没有解。
   */
  unpack: (from: From, options: { to?: string; password?: string; only?: string[]; onProgress?: MakeOptions["onProgress"] } = {}): Job<{ path: string }> =>
    job("archive.unpack", { path: pathOf(from), password: options.password, only: options.only, ...(options.to ? { into: options.to } : besideOf(pathOf(from))) }, options),
  /** 打包文件和文件夹，放在第一个旁边。只有 `zip` 能加密码（AES-256，Windows 自带的解压打不开）。 */
  pack: (paths: string[], options: { kind?: "zip" | "7z" | "tar.gz"; password?: string; onProgress?: MakeOptions["onProgress"] } = {}): Job<MadeFile> =>
    job("archive.pack", { paths, kind: options.kind ?? "zip", password: options.password, ...besideOf(paths[0]!) }, options),
};
