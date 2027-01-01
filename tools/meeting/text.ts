// 会议里的话怎么排、怎么写成文字。不碰数据库和界面，好测。
import { say } from "atlas-sdk";
import { clock } from "../shared/units";

export type Who = "me" | "them";
export interface Said {
  id: string;
  who: Who;
  /** 几点说的，毫秒。 */
  at: number;
  text: string;
}
export interface Meeting {
  id: string;
  title: string;
  began: number;
  /** 还在记的是 `null`。 */
  ended: number | null;
  notes: string;
}
export interface Turn {
  id: string;
  who: Who;
  at: number;
  text: string;
}
export const whoName = (who: Who) => (who === "me" ? say("我", "Me") : say("对方", "Others"));

/** 中文句子直接接上，别的语言中间留空格。 */
const join = (a: string, b: string) => (/[\u2E80-\uFFEF]$/.test(a) || /^[\u2E80-\uFFEF]/.test(b) ? a + b : `${a} ${b}`);
/** 同一个人接着说的并成一段；隔了一分钟以上另起一段。 */
export function turns(lines: Said[]): Turn[] {
  const all: Turn[] = [];
  let last = 0;
  for (const line of [...lines].sort((a, b) => a.at - b.at)) {
    const now = all.at(-1);
    if (now?.who === line.who && line.at - last < 60_000) now.text = join(now.text, line.text);
    else all.push({ id: line.id, who: line.who, at: line.at, text: line.text });
    last = line.at;
  }
  return all;
}
export const dayText = (at: number) => new Date(at).toLocaleString(say("zh-CN", "en-US"), { year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
export const lengthOf = (m: Meeting, now = Date.now()) => clock(((m.ended ?? now) - m.began) / 1000);
export function markdown(m: Meeting, lines: Said[]): string {
  return [
    `# ${m.title}`,
    say(`${dayText(m.began)}，${lengthOf(m)}`, `${dayText(m.began)}, ${lengthOf(m)}`),
    ...(m.notes.trim() ? [`## ${say("我的笔记", "My notes")}`, m.notes.trim()] : []),
    `## ${say("会议文字", "Transcript")}`,
    ...turns(lines).map((t) => `**${whoName(t.who)}** ${clock((t.at - m.began) / 1000)}  \n${t.text}`),
  ].join("\n\n") + "\n";
}
/** 交给 AI 的话。用户在 AI 对话里看过才发。 */
export const question = (m: Meeting, lines: Said[]) =>
  `${say("请把下面的会议记录整理成纪要，分三部分：已确定的事项、谁在什么时候之前做什么、尚未确定的事项。只写记录里有的内容，不确定的请标出来。文字由自动听写生成，可能有错字。", "Turn this meeting transcript into short minutes with three parts: what was decided, who does what by when, and what’s still open. Use only what’s in the transcript and mark anything unclear. It was transcribed automatically, so expect some wrong words.")}\n\n${markdown(m, lines)}`;
