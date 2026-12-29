// 截图、录屏做完以后能交给谁。字母和 shared/capture/Editor.swift 里的对应。
import { say, toast, tools } from "atlas-sdk";

export const TAKERS = {
  p: "atlas.pin/file", t: "atlas.ocr/read", l: "atlas.shotlate/file", x: "atlas.redact/file", b: "atlas.beautify/make", u: "atlas.upload/send", w: "atlas.scrollshot/area",
} as const;
export type Goal = keyof typeof TAKERS;
/** 现在能去哪些地方。没装的不出现。 */
export async function open(except?: Goal): Promise<Goal[]> {
  const have = await tools.can(Object.values(TAKERS));
  return (Object.keys(TAKERS) as Goal[]).filter((key) => key !== except && have.includes(TAKERS[key]));
}
/** 交过去；没打开是 `false`，已经告诉用户了。 */
export async function hand(goal: Goal, files: string[], text?: string): Promise<boolean> {
  const opened = await tools.open(TAKERS[goal], { files, text });
  if (!opened) toast(say("没能打开那个工具", "Couldn’t open that tool"), true);
  return opened;
}
