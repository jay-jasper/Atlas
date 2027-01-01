// 字幕文件：读 SRT / ASS / VTT，挪时间，换格式，加译文。只管文字，不碰文件。
import { say } from "atlas-sdk";

/** `ass` 是 ASS 里这一行原来的每一栏，写回去时样式照旧。 */
export interface Line { from: number; to: number; text: string; ass?: string[] }
export interface Subtitle {
  format: "srt" | "ass" | "vtt";
  lines: Line[];
  /** ASS 里字幕以外的行。 */
  head: string[];
  /** 第几条看不懂，跳过了。 */
  bad: number[];
}

/** `01:02:03,456`、`02:03.45`、`0:00:01.23` 都行。 */
function seconds(text: string): number | null {
  const parts = text.trim().replace(/,/g, ".").split(":");
  if (parts.length < 2 || parts.length > 3) return null;
  const last = /^\d+(\.\d*)?$|^\.\d+$/.test(parts.at(-1)!) ? Number(parts.at(-1)) : NaN;
  const whole = parts.slice(0, -1);
  if (!(last < 60) || !whole.every((one) => /^\d+$/.test(one))) return null;
  return whole.reduce((sum, one) => sum * 60 + Number(one), 0) * 60 + last;
}
const nothing = () => new Error(say("文件中没有字幕", "There are no subtitles in the file"));

export function parse(raw: string): Subtitle {
  // 几个文件拼起来的，中间也会有 BOM
  const all = raw.replace(/\uFEFF/g, "").replace(/\r+\n/g, "\n").replace(/\r/g, "\n");
  return all.includes("[Events]") || all.includes("[Script Info]") ? parseAss(all) : parseTimed(all);
}
function parseAss(all: string): Subtitle {
  const doc: Subtitle = { format: "ass", lines: [], head: [], bad: [] };
  let columns = 10;
  let count = 0;
  for (const line of all.split("\n")) {
    if (line.startsWith("Format:") && doc.head.at(-1) === "[Events]") columns = line.split(",").length;
    if (!line.startsWith("Dialogue:")) { doc.head.push(line); continue; }
    count++;
    const cut = line.slice(9).split(",");
    // 最后一栏是字，里面的逗号不切
    const parts = cut.length > columns ? [...cut.slice(0, columns - 1), cut.slice(columns - 1).join(",")] : cut;
    const [from, to] = [seconds(parts[1] ?? ""), seconds(parts[2] ?? "")];
    if (parts.length !== columns || columns < 4 || from === null || to === null) { doc.bad.push(count); continue; }
    parts[0] = parts[0]!.trim();
    doc.lines.push({ from, to, text: parts.at(-1)!, ass: parts });
  }
  if (!doc.lines.length) throw nothing();
  return doc;
}
function parseTimed(all: string): Subtitle {
  const doc: Subtitle = { format: all.startsWith("WEBVTT") ? "vtt" : "srt", lines: [], head: [], bad: [] };
  const lines = all.split("\n");
  const srt = doc.format === "srt";
  const blank = (n: number) => !lines[n]!.trim();
  const number = (n: number) => (/^[+-]?\d+$/.test(lines[n]!.trim()) ? Number(lines[n]) : null);
  const timed = (n: number) => n < lines.length && /\d:\d.*-->|-->.*\d:\d/.test(lines[n]!);
  let [n, count, numbered] = [0, 0, false];
  let last: number | null = null;
  /** 这一行是不是下一条的编号。字里也会有单独一行的数字，所以隔着空行的、后面没有时间的，要正好接着上一条才算。 */
  const opens = (n: number) => {
    const id = number(n);
    if (id === null) return false;
    if (timed(n + 1)) return true;
    return srt && (n === 0 || blank(n - 1)) && (last === null ? count === 0 : id === last + 1) && n + 1 < lines.length;
  };
  while (n < lines.length) {
    if (!timed(n)) {
      if (opens(n)) {
        [last, numbered] = [number(n), true];
        // 编号和时间中间隔着空行也行；有编号却没有时间，就是坏的一条
        let next = n + 1;
        while (next < lines.length && blank(next)) next++;
        if (next < lines.length && !timed(next) && srt) doc.bad.push(++count);
      }
      n++;
      continue;
    }
    count++;
    if (!numbered && last !== null) last++;
    numbered = false;
    const [from = "", to = ""] = lines[n]!.split("-->");
    const body: string[] = [];
    n++;
    // SRT 的一条到下一条开头才算完，中间有空行也接着收；VTT 规定空行就是完了。少了空行的，下一条的编号和时间不算这一条的字
    while (n < lines.length && !timed(n) && !opens(n) && (srt || !blank(n))) {
      // 空行不留，写回去会把这一条截断
      if (!blank(n)) body.push(lines[n]!);
      n++;
    }
    const [start, end] = [seconds(from), seconds(to.trim().split(" ")[0]!)];
    if (start === null || end === null || end < start) { doc.bad.push(count); continue; }
    doc.lines.push({ from: start, to: end, text: body.join("\n") });
  }
  if (!doc.lines.length) throw nothing();
  return doc;
}

/** VTT 里 `<`、`&` 要写成代号。 */
const unescaped = (text: string) => text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
/** 只剩字：去掉样式记号。 */
export function plain(text: string, format: Subtitle["format"]): string {
  if (format === "ass") return text.replace(/\{[^}]*\}/g, "").replace(/\\N/g, "\n").replace(/\\n/g, "\n").replace(/\\h/g, " ");
  const bare = text.replace(/<\/?[a-zA-Z][^>]*>|<\d[^>]*>|\{\\[^}]*\}/g, "");
  return format === "vtt" ? unescaped(bare) : bare;
}
function stamp(s: number, format: string): string {
  const pad = (n: number, wide = 2) => String(Math.floor(n)).padStart(wide, "0");
  if (format === "ass") {
    const c = Math.round(s * 100);
    return `${Math.floor(c / 360_000)}:${pad((c / 6000) % 60)}:${pad((c / 100) % 60)}.${pad(c % 100)}`;
  }
  const m = Math.round(s * 1000);
  return `${pad(m / 3_600_000)}:${pad((m / 60_000) % 60)}:${pad((m / 1000) % 60)}${format === "vtt" ? "." : ","}${pad(m % 1000, 3)}`;
}
const ASS_HEAD = `[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,PingFang SC,64,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,3,1,2,60,60,50,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text`;
/** `more` 是每条下面加的译文。 */
export function write(doc: Subtitle, format: string, more?: string[]): string {
  const with_ = (text: string, n: number) => (more?.[n] ? `${text}\n${more[n]}` : text);
  const breaks = (text: string) => text.replace(/\n/g, "\\N");
  if (format === "txt") return `${doc.lines.map((line, n) => with_(plain(line.text, doc.format), n)).join("\n")}\n`;
  if (format === "ass" && doc.format === "ass") {
    // 原来就是 ASS：样式、注释都原样留着，只改时间
    const lines = doc.lines.map((line, n) => `Dialogue: ${[line.ass![0], stamp(line.from, "ass"), stamp(line.to, "ass"), ...line.ass!.slice(3, -1), line.text + (more?.[n] ? `\\N${breaks(more[n])}` : "")].join(",")}`);
    const head = [...doc.head];
    while (head.at(-1) === "") head.pop();
    // 字幕那一段后面还有别的段时，插回原处
    const start = head.indexOf("[Events]");
    const after = start < 0 ? -1 : head.findIndex((line, n) => n > start && line.startsWith("["));
    return `${(after < 0 ? [...head, ...lines] : [...head.slice(0, after), ...lines, "", ...head.slice(after)]).join("\n")}\n`;
  }
  if (format === "ass") return `${ASS_HEAD}\n${doc.lines.map((line, n) => `Dialogue: 0,${stamp(line.from, "ass")},${stamp(line.to, "ass")},Default,,0,0,0,,${breaks(with_(plain(line.text, doc.format), n))}`).join("\n")}\n`;
  const text = (line: Line) => (doc.format === "ass" ? plain(line.text, "ass") : doc.format === "vtt" && format !== "vtt" ? unescaped(line.text) : line.text);
  return (format === "vtt" ? "WEBVTT\n\n" : "") + doc.lines.map((line, n) => `${n + 1}\n${stamp(line.from, format)} --> ${stamp(line.to, format)}\n${with_(text(line), n)}\n`).join("\n");
}
/** 先按帧率乘，再推后。提前太多、整条都到开头之前的，就不要了。 */
export function shifted(doc: Subtitle, shift: number, speed: number): Subtitle {
  return { ...doc, lines: doc.lines.map((line) => ({ ...line, from: line.from * speed + shift, to: line.to * speed + shift })).filter((line) => line.to > 0).map((line) => ({ ...line, from: Math.max(0, line.from) })) };
}
export function badNote({ bad }: Subtitle): string {
  if (!bad.length) return "";
  const some = bad.slice(0, 8);
  return say(`第 ${some.join("、")} 条${bad.length > 8 ? `等 ${bad.length} 条` : ""}无法识别，已跳过`, `Skipped ${bad.length} ${bad.length === 1 ? "line" : "lines"} that couldn’t be read: ${some.map((n) => `#${n}`).join(", ")}`);
}
