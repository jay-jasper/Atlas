// 菜单栏图标：旁边写有几篇未读。工具更新完就停，所以内容都留着。
import { type BarContent, say } from "atlas-sdk";

/** 未读有几篇、几个订阅没更新成、一共几个订阅。 */
export interface Unread { count: number; failed: number; feeds: number }
const MOST = 99;
export const unreadText = (count: number) => (count ? say(`${count} 篇未读`, `${count} unread`) : say("没有未读文章", "No unread articles"));
export const failedText = (failed: number) => say(`${failed} 个订阅未能更新`, failed === 1 ? "1 feed couldn’t update" : `${failed} feeds couldn’t update`);

export function barNow({ count, failed, feeds }: Unread): BarContent {
  if (!feeds) return { keep: true, tip: say("还没有订阅，点击添加", "No feeds yet. Click to add one") };
  const tip = [unreadText(count), ...(failed ? [failedText(failed)] : [])].join("\n");
  return { keep: true, tip, ...(count && { parts: [{ icon: "assets/bar.svg" }, { text: count > MOST ? `${MOST}+` : String(count), wide: "88" }] }) };
}
