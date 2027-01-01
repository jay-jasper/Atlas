// 朗读的队列：排着哪几篇、念到第几句。念由 Atlas 去念，跳一句、换快慢都是停下再从那一句念起。
import { language, say, speech, type Spoken } from "atlas-sdk";
import { signal } from "nsh";

export interface Piece { id: number; title: string; lines: Spoken[] }
const queue = signal<Piece[]>([]);
const at = signal(0);
const paused = signal(false);
export const reading = () => queue();
export const place = () => at();
export const resting = () => paused();
/** 正在念的前后几句，给界面看。 */
export const near = () => (queue()[0]?.lines ?? []).map((line, n) => ({ n, text: line.text })).slice(Math.max(0, at() - 4), at() + 9);

let speed = 1;
let voice: { stop: () => void } | undefined;
let count = 0;
/** 念着念着断了（能力程序被别的活弄崩），从那一句接着念，连着两次就不试了。 */
let broken = 0;
let trouble: (error: Error) => void = () => {};
/** 念不下去了告诉谁。 */
export const onTrouble = (heard: (error: Error) => void) => void (trouble = heard);

function hush(): void {
  const old = voice;
  voice = undefined;
  old?.stop();
}
function go(): void {
  hush();
  const piece = queue()[0];
  if (!piece || paused()) return;
  const mine = speech.say(piece.lines, { from: at(), speed, onLine: (n) => { if (voice === mine) at.set(n); } });
  voice = mine;
  mine.then(() => {
    if (voice !== mine) return;
    broken = 0;
    next();
  }, (error: Error & { detail?: string }) => {
    if (voice !== mine) return;
    voice = undefined;
    if (error.detail === "restarted" && ++broken < 3) return go();
    broken = 0;
    stop();
    trouble(error);
  });
}
/** 返回前面还有几篇；没有能念的字是 `null`。`now` 是马上念：换掉正在念的，后面排着的还在。 */
export async function add(text: string, now: boolean): Promise<number | null> {
  const lines = await language.sentences(text);
  if (!lines.length) return null;
  const piece = { id: ++count, title: lines[0]!.text.slice(0, 60), lines };
  if (now) {
    queue.set([piece, ...queue().slice(1)]);
    restart();
    return 0;
  }
  queue.set([...queue(), piece]);
  if (queue().length === 1) restart();
  return queue().length - 1;
}
function restart(): void {
  at.set(0);
  paused.set(false);
  go();
}
export function skip(step: number): void {
  const piece = queue()[0];
  if (!piece) return;
  const to = Math.max(0, at() + step);
  if (to >= piece.lines.length) return next();
  at.set(to);
  go();
}
export function jump(to: number): void {
  if (!queue()[0]?.lines[to]) return;
  at.set(to);
  paused.set(false);
  go();
}
export function next(): void {
  queue.set(queue().slice(1));
  at.set(0);
  go();
}
/** 接着念时从这一句的开头，听得明白。 */
export function toggle(): void {
  if (!queue().length) return;
  paused.set(!paused());
  go();
}
export function remove(id: number): void {
  if (queue()[0]?.id === id) return next();
  queue.set(queue().filter((one) => one.id !== id));
}
export function stop(): void {
  queue.set([]);
  at.set(0);
  paused.set(false);
  go();
}
export function setSpeed(next: number): void {
  if (next === speed) return;
  speed = next;
  if (voice) go();
}
export const nothing = () => say("没有可朗读的文字", "There’s no text to read");
