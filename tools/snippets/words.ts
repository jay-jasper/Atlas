// 面板和片段库都要说的几句话。
import { say } from "atlas-sdk";
import { overlaps, taken } from "./store";

export const explain = (error: unknown) => {
  const text = error instanceof Error ? error.message : String(error);
  return text.startsWith("loop:") ? say(`片段互相套成了圈：${text.slice(5)}`, `These snippets include each other: ${text.slice(5)}`) : text;
};

export const strange = (odd: string[]) => say(`不认识这些变量，会原样插入：${odd.join(" ")}`, `These placeholders aren’t supported and are inserted as they are: ${odd.join(" ")}`);

export const VARIABLES: [code: string, zh: string, en: string][] = [
  ["{date}", "日期", "Date"], ["{time}", "时间", "Time"], ["{date offset=\"+1d\"}", "明天", "Tomorrow"], ["{clipboard}", "剪贴板", "Clipboard"], ["{cursor}", "光标停在这", "Cursor"],
  ["{uuid}", "随机编号", "UUID"], ["{argument name=\"称呼\"}", "插入前填", "Ask me"], ["{argument name=\"选几样\" options=\"甲, 乙, 丙\" type=\"many\"}", "插入前多选", "Pick several"], ["{snippet name=\"\"}", "另一个片段", "Snippet"],
];

/** 这个缩写为什么不能用；能用是 `null`。 */
export function refusal(written: string, id?: string, apps = ""): string | null {
  const keyword = written.trim();
  const clash = taken({ keyword, apps }, id);
  if (/\s/.test(keyword)) return say("缩写里不能有空格", "Keywords can’t contain spaces");
  return clash ? say(`“${clash.name}”已经用了这个缩写`, `“${clash.name}” already uses this keyword`) : null;
}
export function keywordNote(written: string, id?: string, apps = ""): string {
  const [near] = overlaps({ keyword: written.trim(), apps }, id);
  return refusal(written, id, apps) ?? (near
    ? say(`和“${near.name}”的缩写 ${near.keyword} 开头相同，短的会先展开`, `Starts like ${near.keyword} (“${near.name}”). The shorter one expands first`)
    : apps ? say("在选好的应用里打它就会展开", "Type it in the apps you chose to expand")
    : say("在任何应用里打它就会展开。用 ; 或 / 开头不容易误触发", "Type it in any app to expand. Start with ; or / to avoid accidents"));
}
