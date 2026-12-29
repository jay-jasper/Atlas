// 字幕的时间怎么挪，和 native/subtitles 里的 `moved` 一样，界面上先算给用户看。
import { say } from "atlas-sdk";

export type Cue = [from: number, to: number, text: string];
export interface Doc {
  format: string;
  /** 有几条看不懂，跳过了。 */
  note: string;
  cues: Cue[];
}
/** 帧率弄错时按比例改。值要和它们的比例一模一样，所以用算的。 */
export const rates = () => [
  { value: "1", title: say("不变", "Unchanged") }, { value: String(23.976 / 25), title: say("25 改成 23.976", "25 to 23.976") }, { value: String(25 / 23.976), title: say("23.976 改成 25", "23.976 to 25") }, { value: String(24 / 25), title: say("25 改成 24", "25 to 24") },
  { value: String(25 / 24), title: say("24 改成 25", "24 to 25") }, { value: String(23.976 / 24), title: say("24 改成 23.976", "24 to 23.976") }, { value: String(24 / 23.976), title: say("23.976 改成 24", "23.976 to 24") },
];
/** 挪过以后从几秒到几秒；整条都到开头之前的是 `null`，存的时候会去掉。 */
export function moved([from, to]: Cue, shift: number, speed: number): [number, number] | null {
  const end = to * speed + shift;
  return end > 0 ? [Math.max(0, from * speed + shift), end] : null;
}
/** `1:02:03.45`、`2:03.45`。 */
export function stamp(seconds: number): string {
  const all = Math.round(seconds * 100);
  const two = (n: number) => String(n).padStart(2, "0");
  const [h, m, s, c] = [Math.floor(all / 360_000), Math.floor(all / 6000) % 60, Math.floor(all / 100) % 60, all % 100];
  return `${h ? `${h}:${two(m)}` : m}:${two(s)}.${two(c)}`;
}
