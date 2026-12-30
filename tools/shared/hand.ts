// 截图做完以后能交给哪些别的工具。编号只写在这里；字母和 shared/capture/Editor.swift 里的对应。
import { say, toast, tools } from "atlas-sdk";

export const TAKERS = { l: "atlas.translate/shot-file", u: "atlas.upload/send", q: "atlas.chat/chat" } as const;
export type Goal = keyof typeof TAKERS;
/** 现在能去哪些地方。没装的不出现。 */
export async function open(): Promise<Goal[]> {
  const have = await tools.can(Object.values(TAKERS));
  return (Object.keys(TAKERS) as Goal[]).filter((key) => have.includes(TAKERS[key]));
}
/** 交过去；没打开是 `false`，已经告诉用户了。 */
export async function hand(goal: Goal, files: string[], text?: string): Promise<boolean> {
  const opened = await tools.open(TAKERS[goal], { files, text: goal === "q" ? undefined : text }); // `text` 是图在屏幕上的位置，不是要问的话
  if (!opened) toast(say("没能打开那个工具", "Couldn’t open that tool"), true);
  return opened;
}
