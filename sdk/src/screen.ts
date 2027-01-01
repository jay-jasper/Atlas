// 用户在屏幕上框、取色、量；截图、滚动截图、录屏。截和录都要 `screen.capture`；用户没在用这个工具时截、录，另要 `screen.background`；系统没让 Atlas 录屏时抛 `system: screen`。
// 受保护的画面（例如付费影片）拍出来是黑的，这是系统定的。Windows 那边没在真机上跑过。
import type { Held } from "./held";
import { say, why } from "./host";
import { closed, job, listen, type Showing, tellJob } from "./job";

/** 屏幕上的一块，和 `windows.list`、`windows.screens` 给的同一种坐标。 */
export interface ShotArea {
  x: number;
  y: number;
  width: number;
  height: number;
}
/**
 * 拍哪里。`screen` 是一整块屏；`front` 是最前面的普通应用的窗口，不算 Atlas 自己的；`window` 是 `windows.list` 给的 `id`，挡住它的不会拍进去。
 * 窗口不在了抛 `gone: window`，屏幕不在了抛 `gone: display`。
 */
export type ShotWhat = "screen" | "front" | { window: number } | { area: ShotArea };
export interface ShotOptions {
  /** 不写是 `screen`。 */
  what?: ShotWhat;
  /** 哪块屏，`windows.screens` 给的 `id`。不写是指针所在的那块。只有拍 `screen` 时用。 */
  display?: string;
  /** 带上指针，默认不带。Windows 上单独拍窗口时带不了。 */
  cursor?: boolean;
  /** 单独拍窗口时，圆角外面留透明，默认是；`false` 是垫白。 */
  clear?: boolean;
}
export interface FilmOptions {
  what?: ShotWhat;
  /** 同 `ShotOptions`。 */
  display?: string;
  /**
   * 录电脑的声音，或者只录一个应用的（写它的编号）。要 `audio.system`。默认不录。
   * Mac 上只录一个窗口时，`true` 是那个窗口的应用的声音；只录一个应用要 macOS 14.2 或 Windows 10 2004。
   */
  sound?: boolean | (string & {});
  /** 录麦克风：`true` 是平时用的那个，或者写 `audio.mics` 里的编号。要 `microphone`。默认不录。 */
  mic?: boolean | (string & {});
  /** 两种声音都录时分开放，给要剪的用。Mac 上是同一个文件里的两条，Windows 上另存两个 WAV，见 `Filmed` 的 `sounds`。默认合成一条。 */
  split?: boolean;
  /** 一秒几帧，1 到 120，默认 30。 */
  fps?: number;
  /** 默认 `h264`，哪都能放；`hevc` 小四成。Windows 上没有这种编码的电脑抛 `unsupported: hevc`。 */
  codec?: "h264" | "hevc";
  /** 多清楚：`small` 文件小一半，`best` 大一倍。默认 `normal`。 */
  quality?: "small" | "normal" | "best";
  /** 录进指针，默认录。 */
  cursor?: boolean;
  /** 点了哪里画一个圈，默认不画。macOS 14 上只录一个窗口时画不了。 */
  clicks?: boolean;
  /** 存在哪个文件夹，要能写，例如 `files.write:~/Movies/Atlas`。没录完的也藏在里面，给 `recover` 找。 */
  folder: string;
  /** 文件叫什么，不带扩展名；有同名的加编号，绝不盖掉。 */
  name: string;
}
export interface FilmState {
  /** 真的开始录了、停着、正在存、完了。完了以后 `end()` 马上就有结果。 */
  state: "recording" | "paused" | "saving" | "ended";
  /** 录到第几秒，停着的不算。录的时候一秒说两次。 */
  at: number;
  /** 麦克风有多响，分贝，最小 -60。没录麦克风就没有。 */
  level?: number;
  /** 谁停的，`saving` 以后才有：工具、用户点了标记上的“停止”、出了事（屏幕拔了、窗口关了、盘满了）。 */
  by?: "tool" | "user" | "trouble";
  /** 没录成，写成话。只有 `ended` 才有。 */
  failed?: string;
}
export interface Filmed {
  path: string;
  size: number;
  seconds: number;
  width: number;
  height: number;
  /** 分开存的声音，只有 Windows 上写了 `split` 才有。 */
  sounds?: string[];
}
export interface FilmedNow extends Filmed {
  by: "tool" | "user" | "trouble";
  /** 出了什么事，写成话；别的是空的。已经录的照样在。 */
  because: string;
}
export interface Filming {
  /** 停一下、接着录。停着的时候不算时间，画面和声音都不进录像。 */
  pause: (on: boolean) => void;
  /** 停下并存好。已经停了的（用户点了“停止”），等它存好就给；`cancel` 过的是 `null`。没录成抛错。 */
  end: () => Promise<FilmedNow | null>;
  /** 不要了，已经录的也删掉。 */
  cancel: () => void;
}

export interface Measures {
  /** 用户最后用的单位。 */
  unit: "points" | "pixels";
  /** 照量的先后。高分屏上按点量会有半个点。 */
  sizes: { width: number; height: number }[];
}
export interface Guides {
  /** 宽除以高。 */
  ratio: number;
  /** 框里再画什么：三分线、中线、安全区。 */
  lines?: "none" | "thirds" | "center" | "safe";
}

export const screen = {
  // 框、取色、量、放大：只有用户刚用过这个工具才行，按 `Esc` 是 `null`
  /** 框一块。要 `screen.capture`。 */
  pick: () => job<Held | null>("screen.pick", {}),
  /** 系统让不让 Atlas 录屏。没让的话，换窗口的面板里只有图标，没有小图。Windows 上总是 `true`。 */
  access: () => job<boolean>("screen.access", {}),
  /** 请系统问用户，让不让 Atlas 录屏。返回现在让不让；用户打开以后要重新打开 Atlas 才算。只有用户刚用过这个工具才行。Windows 上不问，总是 `true`。 */
  allow: () => job<boolean>("screen.allow", {}),
  /** 取一个颜色，写成 `color(display-p3 …)`。只给颜色不给画面，不用权限。 */
  pickColor: () => job<string | null>("screen.pickColor", {}),
  /**
   * 用户在定住的屏幕上量间距、框大小，能连着量几段，按 `P` 换单位。画面不给工具，只给量出来的。
   * 要 `screen.capture`。
   */
  measure: (options: { unit?: "points" | "pixels" } = {}) => job<Measures | null>("screen.measure", options),
  /** 在指针所在的屏上画一个比例框，框外压暗；鼠标穿得过去，截屏录屏里没有它（Windows 10 2004 以前的录得到）。用 `set` 换样子。要 `overlay`。 */
  guides: (options: Guides, onEnd?: (why: string) => void): Promise<Showing<Guides>> => listen("screen.guides", options, () => {}, onEnd),
  /** 定住屏幕，用户自己放大、在上面画，按 `Esc` 收起。画面不给工具。`onClose` 没有 `why` 就是用户收起的。要 `screen.capture`。 */
  zoom: (onClose?: (why?: string) => void): Promise<() => void> => listen("screen.zoom", {}, () => {}, closed(onClose)),
  /** 拍一张，`Held` 由 Atlas 拿着，要留着用 `keep`。Atlas 自己的窗口不拍进去（Windows 上只有录屏标记做得到）。要 `screen.capture`。 */
  shot: (options: ShotOptions = {}) => job<Held>("screen.shot", { what: "screen", ...options }),
  /**
   * 滚动截图：用户框一块，再往下滚（也能点“自动滚”），拼成一张长图；不要了是 `null`。顶栏、侧栏这些不跟着滚的只留一份。
   * 已经知道是哪块的写 `area`，就不用再框；长和宽都不到 60 点的抛 `failed: area`。只有用户刚用过这个工具才行。要 `screen.capture`。
   */
  scroll: (options: { area?: ShotArea } = {}) => job<Held | null>("screen.scroll", options),
  /**
   * 录屏，存成 MP4，长边最多 3840。录的时候那块屏的角上一直有一个标记：哪个工具在录、录了多久、“停止”。工具关不掉也挪不走它，录像里没有它（Windows 10 2004 以前的录得到）。
   * 边录边写进硬盘，断电、Atlas 关了、程序崩了，用 `recover` 找回，最多少最后几秒。录屏单独在一个程序里做，别的工具出错不影响它。
   * 太小的一块抛 `failed: area`，盘快满了抛 `limit: disk`。要 `screen.capture`，录声音另要 `audio.system`、`microphone`。
   */
  record({ sound, mic, folder, name, ...options }: FilmOptions, { onState }: { onState?: (now: FilmState) => void } = {}): Filming {
    // 写法和 `audio.record` 的 `tracks` 一样，Atlas 照它看要哪几项权限
    const tracks = [
      ...(sound ? [{ from: sound === true ? "system" : sound, name: say("电脑的声音", "Computer audio") }] : []),
      ...(mic ? [{ from: "mic", name: say("麦克风", "Microphone"), ...(mic === true ? {} : { id: mic }) }] : []),
    ];
    let last: FilmState = { state: "recording", at: 0 };
    const tell = (now: FilmState) => onState?.((last = now));
    // `name` 一栏由 Atlas 写工具的名字，文件名放 `title`
    const own = job<FilmedNow | null>("screen.record", { what: "screen", ...options, tracks, folder, title: name }, { onSay: (said) => tell(said as FilmState) });
    const done = own.then((film) => film && { ...film, because: film.because && why(film.because) });
    done.then(
      () => tell({ ...last, state: "ended" }),
      (error: Error) => tell({ ...last, state: "ended", failed: error.message }),
    );
    return {
      pause: (on) => tellJob(own.id, { do: on ? "pause" : "resume" }),
      end: () => {
        tellJob(own.id, { do: "finish" });
        return done;
      },
      cancel: () => tellJob(own.id, { do: "cancel" }),
    };
  },
  /** 上次没录完的存好，返回存在哪；没有是空的。只找这个工具自己录在这个文件夹里的。工具打开时叫一次，录到一半断了也叫一次。要 `screen.capture`。 */
  recover: ({ folder }: { folder: string }) => job<Filmed[]>("screen.recover", { folder }),
};
