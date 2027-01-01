// 几样由 Atlas 画的小窗：能拖、每一帧都在动，不经过脚本。工具只给内容和设置。都要 `overlay`。
import { type HearFrom, showing } from "./audio";
import { type From, pathOf } from "./held";
import { listen, type Showing, tellJob } from "./job";

export interface CaptionLook {
  /** 下面一行译成什么，空的是不译。用系统的离线翻译。 */
  to: string;
  /** 字多大。 */
  size: number;
  /** 鼠标穿过去。 */
  through: boolean;
}
/** 实时字幕：听哪里就把那里说的写在屏幕下方，不保存。另要 `microphone` 或 `audio.system`。Windows 上只认中文和英文，先看 `speech.ready`。 */
export const captions = {
  open: async (what: { from: HearFrom; language: string }, now: CaptionLook, onEnd?: (why: string) => void): Promise<Showing<CaptionLook>> =>
    showing(await listen("overlay.captions", { ...what, now }, () => {}, onEnd)),
};

export interface PromptLook {
  /** `even` 匀速，`voice` 出声才走，`follow` 念到哪跟到哪。后两种要 `microphone`，没给就先匀速；Windows 上没有 `follow`，也当匀速。 */
  mode: "even" | "voice" | "follow";
  /** 1 是中文一分钟 240 字、英文 140 词，0.4 到 2.5。 */
  pace: number;
  size: number;
  /** 行距，几倍字号。 */
  gap: number;
  align: "left" | "center";
  mirror: boolean;
  /** 底有多黑，0 到 1。 */
  back: number;
  /** 开始前倒数三秒。 */
  count: boolean;
  /** 说的是哪种，空的是看稿子。 */
  language: string;
  mic: string;
  /** 拖到哪、多大：中间、上边、宽、高；没动过是 `null`。`docked` 是贴着摄像头。 */
  place: number[] | null;
  docked: boolean;
}
export interface Prompting extends Showing<PromptLook> {
  press: (what: "pause" | "faster" | "slower" | "back" | "follow") => void;
  /** 回 `onAsk`：麦克风要到了没有。 */
  answer: (allowed: boolean) => void;
}
/** 提词窗，贴在摄像头下面。`[看镜头]` 这样的不念，`[停]` 等两秒。截屏里看不到。 */
export const prompter = {
  /** 从第 `at` 个字念起；已经开着就换稿子。`onLook` 是用户在窗里改了什么，`onAsk` 是用户打开了要听声音的走法，去要麦克风。 */
  open: async (text: string, at: number, now: PromptLook, on: { onLook?: (next: Partial<PromptLook>) => void; onAsk?: () => void; onEnd?: (why: string) => void } = {}): Promise<Prompting> => {
    const open = await listen<Partial<PromptLook> & { ask?: true }>("overlay.prompter", { text, at, now }, ({ ask, ...next }) => (ask ? on.onAsk?.() : on.onLook?.(next)), on.onEnd);
    return Object.assign(() => open(), {
      set: (next: Partial<PromptLook>) => open.set(next),
      press: (what: string) => tellJob(open.id, { do: what }),
      answer: (allowed: boolean) => tellJob(open.id, { do: allowed ? "listen" : "refused" }),
    });
  },
};

export interface PictureOptions {
  title: string;
  /** 能换着看的另一张，和按钮上写什么：现在看着第一张时写 `other`，看着另一张时写 `back`。 */
  other?: { picture: From; other: string; back: string };
  /** 下面的几个按钮，按了哪个给 `onPress`，窗口不自己关。 */
  buttons?: string[];
  onPress?: (n: number) => void;
  /** 盖在屏幕上原来的位置：左、上、宽、高，左上角是 0；Windows 上按像素算。不写就在中间。 */
  at?: number[];
}
/** 给用户看一张图的小窗，浮在别的窗口上面，不抢走正在用的应用。返回关掉用的；`onEnd` 是用户关了。 */
export const showPicture = ({ other, onPress, ...options }: PictureOptions & { picture: From }, onEnd?: (why: string) => void) => {
  const { picture, ...rest } = options;
  return listen<{ pressed: number }>("overlay.picture", { ...rest, path: pathOf(picture), ...(other ? { other: pathOf(other.picture), words: { other: other.other, back: other.back } } : {}) }, ({ pressed }) => onPress?.(pressed), onEnd);
};
