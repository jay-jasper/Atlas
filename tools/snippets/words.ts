// 面板和片段库都要说的几句话。
import { say } from "atlas-sdk";
import { KEPT_DAYS, overlaps, type Snippet, taken } from "./store";
import { wordy } from "./typed";

export const explain = (error: unknown) => {
  const text = error instanceof Error ? error.message : String(error);
  return text.startsWith("loop:") ? say(`片段之间循环引用：${text.slice(5)}`, `These snippets include each other: ${text.slice(5)}`) : text;
};

export const strange = (odd: string[]) => say(`无法识别以下变量，将原样插入：${odd.join(" ")}`, `These placeholders aren’t supported and are inserted as they are: ${odd.join(" ")}`);

/** 前四个最常用，别的收在“更多”里。 */
export const variables = (): { code: string; title: string }[] => [
  { code: "{date}", title: say("日期", "Date") }, { code: "{clipboard}", title: say("剪贴板", "Clipboard") }, { code: "{cursor}", title: say("光标位置", "Cursor") },
  { code: `{argument name="${say("称呼", "Name")}"}`, title: say("插入前填写", "Fill in") },
  { code: "{time}", title: say("时间", "Time") }, { code: "{date offset=\"+1d\"}", title: say("明天", "Tomorrow") },
  { code: `{argument name="${say("选几样", "Pick")}" options="${say("甲, 乙, 丙", "A, B, C")}" type="many"}`, title: say("插入前多选", "Pick several") },
  { code: "{snippet name=\"\"}", title: say("另一个片段", "Another snippet") }, { code: "{uuid}", title: say("随机编号", "Random ID") },
];
export const USUAL = 4;

/** 这个缩写为什么不能用；能用是 `null`。 */
export function refusal(written: string, id?: string, apps = ""): string | null {
  const keyword = written.trim();
  const clash = taken({ keyword, apps }, id);
  if (/\s/.test(keyword)) return say("缩写不能包含空格", "Keywords can’t contain spaces");
  return clash ? say(`“${clash.name}”已使用此缩写`, `“${clash.name}” already uses this keyword`) : null;
}
/** 要提醒的才说，没事就不写。 */
export function keywordNote(written: string, id?: string, apps = ""): string | undefined {
  const keyword = written.trim();
  const [near] = overlaps({ keyword, apps }, id);
  return refusal(written, id, apps) ?? (near ? say(`与“${near.name}”的缩写 ${near.keyword} 开头相同，较短的会先展开`, `Starts like ${near.keyword} (“${near.name}”). The shorter one expands first`)
    : keyword && wordy(keyword[0]!) ? say("以字母开头的缩写，输入空格或标点后才会展开。以 ; 或 / 开头则立即展开", "Starts with a letter, so it waits for a space or punctuation. Start with ; or / to expand right away")
    : undefined);
}

const DAY = 86_400_000;
/** 表格里那一栏，写得短。 */
export function ago(at: number, now = Date.now()): string {
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const days = Math.ceil((midnight - at) / DAY);
  if (now - at < 3_600_000) return say("刚刚", "Just now");
  if (days <= 0) return say("今天", "Today");
  if (days === 1) return say("昨天", "Yesterday");
  if (days < 30) return say(`${days} 天前`, `${days}d ago`);
  const then = new Date(at);
  return say(`${then.getFullYear()}.${then.getMonth() + 1}.${then.getDate()}`, then.toDateString().slice(4));
}
/** 右边那一栏：上次什么时候用的；删掉的写还留多久。 */
export const lately = (s: Snippet, now = Date.now()): string => {
  if (s.deleted === null) return s.used ? ago(s.used, now) : "";
  const left = Math.max(1, Math.ceil(KEPT_DAYS - (now - s.deleted) / DAY));
  return say(`保留 ${left} 天`, `${left}d left`);
};
