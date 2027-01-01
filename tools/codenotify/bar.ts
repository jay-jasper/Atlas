// 菜单栏图标：旁边写有几条要处理，构建失败时变红。工具做完就停，所以内容都留着。
import { type BarContent, say } from "atlas-sdk";
import type { Row, Why } from "./source";

const ICON = { icon: "assets/bar.svg" };
const MOST = 99;
export const words = (why: Why) => ({ review: say("等你评审", "Needs your review"), failed: say("构建失败", "Build failed"), mention: say("提到你", "Mentions you") })[why];

/** `rows` 只要这次真的读到的那几个账号的；`wrong` 是没读到的为什么。 */
export function barNow(rows: Row[], wrong: string[], accounts: number): BarContent {
  if (!accounts) return { keep: true, tip: say("还没有账号，点击添加", "No accounts yet. Click to add one") };
  const count = (why: Why) => rows.filter((one) => one.why === why).length;
  const tip = [
    ...(["failed", "review", "mention"] as const).flatMap((why) => (count(why) ? [`${words(why)}  ${count(why)}`] : [])),
    ...wrong,
  ].join("\n") || say("没有需要处理的", "Nothing needs you");
  // 一条也没有，可能只是没读到，不能看着像没事
  if (!rows.length) return { keep: true, tip, ...(wrong.length && { parts: [ICON, { symbol: "exclamationmark.triangle" }] }) };
  return { keep: true, tip, alert: count("failed") > 0, parts: [ICON, { text: rows.length > MOST ? `${MOST}+` : String(rows.length), wide: "88" }] };
}
