// 处理 PDF，原来的不动，在本机做。不用权限：只动工具已经能读的，结果放在旁边。Windows 上还没有。
import { type From, type ImageStep, pathOf } from "./held";
import { type Job, job } from "./job";
import { besideOf, type MadeFile, type MakeOptions } from "./making";

export interface MadePdf extends MadeFile {
  pages: number;
}
export interface PdfOptions extends MakeOptions {
  /** 加过密的要填。没填抛 `failed: locked`，不对抛 `failed: password`。 */
  password?: string;
}
const one = <T>(name: string, from: From, options: PdfOptions, more: object = {}): Job<T> =>
  job<T>(name, { ...more, path: pathOf(from), password: options.password, ...besideOf(pathOf(from), options) }, options);

export const pdf = {
  /** 几页，有没有密码。有密码又没填对时 `pages` 是 `null`。 */
  info: (from: From, password?: string) => job<{ pages: number | null; locked: boolean }>("pdf.info", { path: pathOf(from), password }),
  /** 合成一个，放在第一个旁边。`starts` 是每一份从第几页开始。 */
  merge: (froms: From[], options: PdfOptions = {}) =>
    job<MadePdf & { starts: number[] }>("pdf.merge", { paths: froms.map(pathOf), password: options.password, ...besideOf(pathOf(froms[0]!), options) }, options),
  /** 拆成一页一个，放进一个新文件夹，返回文件夹在哪。 */
  split: (from: From, options: PdfOptions = {}) => one<{ path: string; pages: number }>("pdf.split", from, options),
  /** 只要几页。`pages` 写成 `1-3, 5, 8-`，写得不对抛 `failed: pageNumbers 一共几页`。 */
  pick: (from: From, pages: string, options: PdfOptions = {}) => one<MadePdf>("pdf.pick", from, options, { pages }),
  /** 向右转多少度。`only` 是哪几页，写法同上，不写是全部；返回的 `pages` 是转了几页。 */
  rotate: (from: From, turn: 90 | 180 | 270, options: PdfOptions & { only?: string } = {}) => one<MadePdf>("pdf.rotate", from, options, { turn, pages: options.only }),
  /** 只重新压里面的图片，文字还是文字。小不了 3% 就不写，返回 `null`。 */
  shrink: (from: From, options: PdfOptions = {}) => one<(MadePdf & { old: number }) | null>("pdf.shrink", from, options),
  /** 每页一张 PNG（200 dpi），放进一个新文件夹，返回文件夹在哪。 */
  toImages: (from: From, options: PdfOptions = {}) => one<{ path: string; pages: number }>("pdf.toImages", from, options),
  /** 几张图合成一个，一张一页，放在第一张旁边。`steps` 只认 `resize`。 */
  fromImages: (froms: From[], options: MakeOptions & { quality?: number; steps?: ImageStep[] } = {}) =>
    job<MadePdf>("pdf.fromImages", { paths: froms.map(pathOf), quality: options.quality, steps: options.steps, ...besideOf(pathOf(froms[0]!), options) }, options),
  /** 加密码，只能用英文字母、数字和符号。 */
  lock: (from: From, password: string, options: PdfOptions = {}) => one<MadePdf>("pdf.lock", from, options, { new: password }),
  /** 去掉密码，现在的密码写在 `password`。 */
  unlock: (from: From, options: PdfOptions = {}) => one<MadePdf>("pdf.unlock", from, options),
};
