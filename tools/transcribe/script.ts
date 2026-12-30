// 听到的话写成哪种格式。识别只做一次，换格式、改错词都在这里重写，不用再听。
import { type Fix, fixer } from "../shared/fixes";
import type { Cue } from "./cues";

export interface Heard {
  /** 听到的是哪种语言。 */
  language: string;
  /** 每一句，长的已经切成字幕放得下的几条；几条接起来是整句。 */
  lines: Cue[][];
}
export const FORMATS = ["txt", "srt", "vtt", "md"] as const;
export type Format = (typeof FORMATS)[number];

function stamp(seconds: number, dot: string): string {
  const all = Math.round(seconds * 1000);
  const two = (n: number) => String(Math.floor(n)).padStart(2, "0");
  return `${two(all / 3_600_000)}:${two((all / 60_000) % 60)}:${two((all / 1000) % 60)}${dot}${String(all % 1000).padStart(3, "0")}`;
}
/** 改错词只换字，时间一点不动。 */
export function written(heard: Heard, format: Format, title: string, fixes: Fix[]): string {
  const fix = fixer(fixes);
  const lines = heard.lines.filter((cues) => cues.length).map((cues) => {
    const texts = fix(cues.map((cue) => cue[2]));
    return cues.map(([from, to], n): Cue => [from, to, texts[n]!]);
  });
  if (format === "srt" || format === "vtt") {
    const safe = (text: string) => (format === "vtt" ? text.replace(/&/g, "&amp;").replace(/</g, "&lt;") : text);
    // 改好的字归前一条以后，后一条可能只剩标点
    const cues = lines.flat().filter((cue) => /[\p{L}\p{N}]/u.test(cue[2]));
    return (format === "vtt" ? "WEBVTT\n\n" : "") + cues.map(([from, to, text], n) => `${n + 1}\n${stamp(from, format === "vtt" ? "." : ",")} --> ${stamp(to, format === "vtt" ? "." : ",")}\n${safe(text.trim())}\n`).join("\n");
  }
  const whole = lines.map((cues) => ({ from: cues[0]![0], to: cues.at(-1)![1], text: cues.map((cue) => cue[2]).join("").trim() }));
  if (format === "md") return `# ${title}\n\n${whole.map((line) => `**${stamp(line.from, ".").slice(0, 8)}** ${line.text}`).join("\n\n")}\n`;
  let out = "";
  whole.forEach((line, n) => {
    // 停得久一点就另起一段；挨着汉字不留空格
    if (n) out += line.from - whole[n - 1]!.to > 1.5 ? "\n\n" : /[\u2E80-\uFFEF]$/.test(out) || /^[\u2E80-\uFFEF]/.test(line.text) ? "" : " ";
    out += line.text;
  });
  return `${out}\n`;
}
