// 取过的颜色和色板，几条命令和主窗口都用这一份。
import { clipboard, image, release, say, screen, setting, toast } from "atlas-sdk";
import { contrast, formats, isWide, nearest, over, parseColor, toHex } from "../shared/color";
import { saved } from "../shared/saved";

const KEPT = 60;
export const FORMATS = ["HEX", "RGB", "HSL", "OKLCH", "Display P3", "SwiftUI", "UIKit"];
export interface Palette {
  id: string;
  name: string;
  colors: string[];
}
export const picked = saved<string[]>("picked", []);
export const palettes = saved<Palette[]>("palettes", []);

export const hex = (color: string) => toHex(parseColor(color)!);
/** 照用户设的写法写。 */
export const written = (color: string, format = setting<string>("format") ?? "HEX") => formats(parseColor(color)!).find((f) => f.name === format)?.text ?? hex(color);
/** 打进来的颜色统一成一种写法，同一个颜色不会记两遍；太艳的用 Display P3，不丢掉。 */
export function typed(text: string): string | null {
  const color = parseColor(text);
  return color && (isWide(color) ? formats(color).find((f) => f.name === "Display P3")!.text : toHex(color));
}
export const lines = (colors: string[]) => colors.map((color) => written(color)).join("\n");
export const variables = (colors: string[]) => colors.map((color, i) => `--color-${i + 1}: ${written(color, "OKLCH")};`).join("\n");

export async function remember(color: string): Promise<void> {
  await picked.ready;
  await picked.set([color, ...picked().filter((c) => c !== color)].slice(0, KEPT));
}
export const forget = (color: string) => picked.set(picked().filter((c) => c !== color));

export async function addPalette(name: string, colors: string[]): Promise<string> {
  await palettes.ready;
  const id = `${Date.now()}`;
  await palettes.set([{ id, name, colors: [...new Set(colors)] }, ...palettes()]);
  return id;
}
export const changePalette = (id: string, change: (palette: Palette) => Palette) => palettes.set(palettes().map((p) => (p.id === id ? change(p) : p)));
export const removePalette = (id: string) => palettes.set(palettes().filter((p) => p.id !== id));

/** 在屏幕上点一个颜色，只有 Mac 能用；没点是 `null`。 */
export async function fromScreen(): Promise<string | null> {
  const color = await screen.pickColor();
  return color && parseColor(color) ? color : null;
}
/** 取一个，复制，记下来。 */
export async function pick(): Promise<string | null> {
  const color = await fromScreen();
  if (!color) return null;
  const text = written(color);
  await clipboard.write({ text });
  toast(say(`已复制 ${text}`, `Copied ${text}`));
  await remember(color);
  return color;
}

export const IMAGES = ["png", "jpg", "jpeg", "heic", "webp", "gif", "tif", "tiff", "bmp", "avif"];
export const isImage = (path: string) => IMAGES.includes(path.split(".").at(-1)!.toLowerCase());
export interface Found {
  image: string;
  width: number;
  height: number;
  colors: { color: string; part: number }[];
}
/** `clipboard`、`screen` 或者图片在哪。截屏时取消是 `null`。 */
export async function readImage(from: string): Promise<Found | null> {
  const held = from === "clipboard" ? await clipboard.currentImage() : from === "screen" ? await screen.pick() : null;
  if (from === "clipboard" && !held) throw new Error(say("剪贴板里没有图片", "There’s no image on the clipboard"));
  if (from === "screen" && !held) return null;
  const at = held ?? from;
  try {
    const [small, colors, { width, height }] = await Promise.all([image.thumb(at), image.colors(at), image.info(at)]);
    return { image: small, width, height, colors };
  } finally {
    if (held) release(held);
  }
}

const BODY = 4.5;
const LARGE = 3;
/** 两个颜色放一起看不看得清；有一个认不出来是 `null`。 */
export function judge(front: string, back: string) {
  const [a, b, white] = [parseColor(front), parseColor(back), parseColor("#fff")!];
  if (!a || !b) return null;
  const under = over(b, white);
  const top = over(a, under);
  const ratio = contrast(top, under);
  const better = ratio < BODY ? nearest(top, under, BODY) : null;
  return {
    front: toHex(top), back: toHex(under), better: better && toHex(better),
    // 往下取，4.498 不能写成 4.5
    text: `${ratio >= BODY ? say("正文合格", "Good for body text") : ratio >= LARGE ? say("大字合格，正文不合格", "Good for large text only") : say("不合格", "Not readable enough")}${say("，", ", ")}${(Math.floor(ratio * 100) / 100).toFixed(2)} : 1`,
  };
}
