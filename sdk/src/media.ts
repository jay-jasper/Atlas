// 正在放什么，和控制播放；视频压小、转动图、只留声音，去噪。
import { call } from "./host";
import { type From, pathOf } from "./held";
import { type Job, job, listen, type Showing } from "./job";
import { besideOf, type MadeFile, type MakeOptions } from "./making";

export interface NowPlaying {
  /** 没有在放。 */
  none?: boolean;
  title?: string | null;
  artist?: string | null;
  album?: string | null;
  /** 一共几秒、放到第几秒、放得多快（0 是停着），和 `at` 是什么时候的（1970 年起的秒）。 */
  length?: number | null;
  at?: number | null;
  rate?: number;
  when?: number | null;
  /** 封面，和给小地方用的。只在换了的时候带着。 */
  cover?: string;
  thumb?: string;
  app?: string | null;
  from?: { id?: string; name?: string; icon?: string };
}
/** 剪哪一段、做成什么样的动图。时间都是秒。 */
export interface GifLook {
  from?: number;
  to?: number;
  /** 每秒几帧，默认 12，最多 50。 */
  fps?: number;
  /** 多少像素宽，默认 640，不会放大。 */
  width?: number;
  /** 快慢，0.25 到 8。 */
  speed?: number;
  /** 只要画面的哪一块，用占画面的比例写。 */
  crop?: { x: number; y: number; width: number; height: number };
}
export interface Shrink {
  /** 每像素每帧多少位：0.09 清楚，0.055（默认）一般，0.03 小。 */
  level?: number;
  /** 最多多少字节。压不到抛 `failed`。 */
  under?: number;
  /** 短边最多多少像素，不写是不缩。 */
  height?: number;
  /** 用 HEVC，更小，但不是哪里都能放。 */
  hevc?: boolean;
}
export interface Noise {
  /** 去掉多少，0 到 100。 */
  amount?: number;
  /** 没人说话时静音。 */
  gate?: boolean;
}
function convert(from: From, options: MakeOptions & { as: "mp4" } & Shrink): Job<(MadeFile & { old: number }) | null>;
function convert(from: From, options: MakeOptions & { as: "gif"; /** 最多多少字节，大了自动缩小。 */ under?: number } & GifLook): Job<MadeFile & { width: number }>;
function convert(from: From, options: MakeOptions & { as: "m4a" }): Job<MadeFile>;
function convert(from: From, { onProgress, add, ...rest }: MakeOptions & { as: string }): Job<never> {
  return job("media.convert", { ...rest, path: pathOf(from), ...besideOf(pathOf(from), { add }) }, { onProgress });
}

/** 前三样要 `media.control`；处理文件的不用权限，只动工具已经能读的，都在本机做。Windows 上 HEVC 视频要用户装微软商店里的扩展，没装抛 `failed: needsCodec`。 */
export const media = {
  /** 正在放什么；换歌、暂停了就说，一开始先说一次。 */
  onNow: (heard: (now: NowPlaying) => void, onEnd?: (why: string) => void) => listen("media.onNow", {}, heard, onEnd),
  /** 替用户按：播放和暂停、下一首、上一首。 */
  press: (what: "toggle" | "next" | "previous") => call("media.press", { what }),
  /** 跳到第几秒。 */
  seek: (at: number) => call("media.press", { seek: at }),

  /** 多长、多大、有没有声音。没有画面的没有 `width`。 */
  info: (from: From) => job<{ seconds: number; sound: boolean; width?: number; height?: number }>("media.info", { path: pathOf(from) }),
  /** 视频压小成 MP4、只留声音、剪一段做成动图，放在旁边。一次只做一个，多的排队。压 MP4 没变小就不写，返回 `null`。 */
  convert,
  /** 做成动图大约多大、几帧，和第一帧的样子（给 `<Image src>`）。 */
  guess: (from: From, look: GifLook) => job<{ bytes: number; count: number; width: number; image: string }>("media.guess", { ...look, path: pathOf(from) }),
  /** 去掉噪声只留人声，录音和视频都行，视频的画面一点不动。放在旁边。 */
  clean: (from: From, { onProgress, add, ...rest }: Noise & MakeOptions = {}) => job<MadeFile>("media.clean", { ...rest, path: pathOf(from), ...besideOf(pathOf(from), { add }) }, { onProgress }),
  /** 试听 12 秒，反复放；准备好了叫 `ready`。用 `set({ which: 0 })` 换成原来的，1 是去噪的，两边对得上。叫返回的就停。 */
  compare: (from: From, noise: Noise, ready: () => void, onEnd?: (why: string) => void): Promise<Showing<{ which: 0 | 1 }>> => listen("media.compare", { ...noise, path: pathOf(from) }, () => ready(), onEnd),
};
