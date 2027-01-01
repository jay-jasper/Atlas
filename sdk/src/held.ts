// Atlas 替工具拿着的图和声音：截的图、画的二维码。内容不进脚本，只有一个路径，工具停了就清掉。
import { call, post } from "./host";
import { files } from "./files";
import { closed, type Job, job, listen, type Showing } from "./job";
import { besideOf, type MadeFile, type MakeOptions } from "./making";

export interface Held {
  /** 能直接给 `<Image src>`，也能给 `files.read`、`files.copy`。要留着就用 `keep` 存出去。 */
  path: string;
  kind: "image" | "audio" | "video" | "file";
  size: number;
  /** 图片的像素。 */
  width?: number;
  height?: number;
  seconds?: number;
}
/** 收文件的地方，路径和 `Held` 都行。 */
export type From = string | Held;
export const pathOf = (from: From) => (typeof from === "string" ? from : from.path);

/**
 * 存成文件，返回真正存在哪：有同名的会加编号。写完整的位置要能写那个文件夹；
 * `beside` 是放在用户亲手交来的文件旁边，名字后面加 `add`，这样不用另要权限。
 */
export async function keep(held: Held, to: string | { beside: string; add: string }): Promise<string> {
  if (typeof to !== "string") return job<string>("held.keep", { path: held.path, ...to });
  const { done, failed } = await files.copy([{ from: held.path, to }]);
  if (!done[0]) throw new Error(failed[0]?.why ?? "failed");
  return done[0].to;
}
/** 不用了。不叫也行，工具停下时会清；一次做很多张时叫一下，少占硬盘。 */
export const release = (...all: Held[]) => post("held.release", { paths: all.map((one) => one.path) });

/** 用户在屏幕上选。都只有刚用过这个工具才行，按 `Esc` 是 `null`。 */
export const screen = {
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
};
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

/**
 * 要长久留着、又不用给用户找的图，例如对话里带的。Atlas 替工具保管，重开还在，删掉工具的数据才没；工具只有路径，自己写不进去。
 */
export const kept = {
  /** 抄一份进来，返回新的位置，和 `files` 一一对应；已经在里面的不再抄。要读得到原来的那些；`Held` 抄好就清掉，不用再 `release`。 */
  add: (files: From[]) => job<string[]>("held.store", { paths: files.map(pathOf) }),
  /** 不要了。只删里面的，别处的不动。 */
  drop: (paths: string[]) => call("held.release", { paths }),
};

export interface SeenLine {
  text: string;
  /** 占图片的比例，左上角是 0。 */
  box: { x: number; y: number; width: number; height: number };
}
/** 认图里的东西，都在本机做。 */
export const vision = {
  /** 二维码和条码里的内容。 */
  codes: (from: From) => job<string[]>("vision.codes", { path: pathOf(from) }),
  /** 图上的字，一行一行的。Windows 上要系统装了那种语言的“光学字符识别”，一种都没有抛 `failed: ocr.none`。 */
  text: (from: From) => job<SeenLine[]>("vision.text", { path: pathOf(from) }),
  /** 画二维码，边长大约 `size` 个像素。内容太长抛 `limit`。 */
  makeCode: (text: string, size = 480) => job<Held>("vision.makeCode", { text, size }),
  /** 同上，给 `<Image src>` 直接显示，不写进硬盘。密钥这类内容用它。 */
  showCode: (text: string, size = 480) => job<string>("vision.makeCode", { text, size, inline: true }),
};

/**
 * 做图片的几步。`resize` 只缩不放；`strip` 去掉位置、相机这些拍摄信息；`mark` 加水印，一次最多用一张水印图：
 * `size` 是占图宽多少（默认 0.2），`alpha` 是多明显（默认 0.6），`place` 默认右下角，`tile` 是铺满。
 */
export type ImageStep =
  | { do: "resize"; longest: number }
  | { do: "resize"; percent: number }
  | { do: "strip" }
  | ({ do: "mark"; size?: number; alpha?: number; place?: "top-left" | "top" | "top-right" | "left" | "center" | "right" | "bottom-left" | "bottom" | "bottom-right" | "tile" } & ({ text: string; /** 写成 `#RRGGBB`。 */ color?: string } | { image: From }));
export interface ImageMake extends MakeOptions {
  /** 存成哪种。不写就和原来一样，系统写不了的存成 PNG。 */
  as?: "jpg" | "png" | "heic" | "avif" | "tiff";
  /** 0 到 1，默认 0.85。 */
  quality?: number;
  /** 不放在旁边：`held` 由 Atlas 拿着，`replace` 换掉原来的，旧的进废纸篓。 */
  to?: "held" | "replace";
}
export interface MadeImage extends MadeFile {
  width: number;
  height: number;
  /** 原来多大。 */
  old: number;
}
function make(from: From, steps: ImageStep[], options: ImageMake & { /** 压小：PNG 减到 256 色以内，动图每帧都留着，别的重新压。小不了 3% 就不写，返回 `null`。 */ smaller: true; /** 最多多少字节：先降画质，还不行再缩小。压不到抛 `failed: notSmallEnough`。 */ under?: number }): Job<MadeImage | null>;
function make(from: From, steps?: ImageStep[], options?: ImageMake): Job<MadeImage>;
function make(from: From, steps: ImageStep[] = [], { onProgress, add, to, ...rest }: ImageMake = {}): Job<MadeImage | null> {
  const path = pathOf(from);
  const mark = steps.find((step): step is ImageStep & { image: From } => "image" in step);
  const where = to === "held" ? {} : to === "replace" ? { replace: path } : besideOf(path, { add });
  // 水印图单独一栏，Atlas 要看过能不能读
  return job("image.make", { ...rest, path, steps: steps.map((step) => ({ ...step, image: undefined })), logo: mark && pathOf(mark.image), ...where }, { onProgress });
}

/** 处理图片，不动原来的。Windows 上 HEIC、AVIF 和相机原片要用户装微软商店里的扩展，没装抛 `failed: needsCodec HEIC` 这样的。 */
export const image = {
  /** 主体留下，背景透明，裁到刚好。没找到主体抛 `failed`。只有 Mac。 */
  cutout: (from: From) => job<Held>("image.cutout", { path: pathOf(from) }),
  /** 多少像素，已经算上转正；`count` 是动图有几张。 */
  info: (from: From) => job<{ width: number; height: number; count: number }>("image.info", { path: pathOf(from) }),
  /** 主要的几种颜色，写成 `oklab(…)`，`part` 是各占多少。 */
  colors: (from: From, count = 8) => job<{ color: string; part: number }[]>("image.colors", { path: pathOf(from), count }),
  /** 把图上的字换掉，写在原来的位置。`x`、`y`、`width`、`height` 是占图的比例，`line` 是原来一行占图高的多少。 */
  write: (from: From, blocks: { x: number; y: number; width: number; height: number; line: number; text: string }[]) => job<Held>("image.write", { path: pathOf(from), blocks }),
  /** 用户选的图片不能直接显示，用这个要一张小的，长边最多 `size`。 */
  thumb: (from: From, size = 480) => job<string>("image.thumb", { path: pathOf(from), size }),
  /** 给 `<Image src>` 看的一张：整张缩到长边 `longest`，或者按原来的像素切一块，`part` 用占图片的比例写。 */
  view: (from: From, how: { longest: number } | { part: { x: number; y: number; width: number; height: number } }) => job<Held>("image.view", { ...how, path: pathOf(from) }),
  /** 改尺寸、换格式、压小、加水印、去掉拍摄信息，可以一次做几样。 */
  make,
};
