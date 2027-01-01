// 菜单栏图标：旁边写着架子上有几件，文件拖上去就放进架子。
import { type BarContent, say } from "atlas-sdk";

/** `null` 是还不知道：没打开成，或者断了。 */
export function barNow(count: number | null): BarContent {
  const text = count ? (count > 99 ? "99+" : String(count)) : "";
  return {
    parts: [{ icon: "assets/bar.svg" }, ...(text ? [{ text, wide: text.replace(/\d/g, "0") }] : [])],
    tip: count === null ? say("暂存架", "Shelf") : count ? say(`架子上有 ${count} 件`, `${count} item${count === 1 ? "" : "s"} on the shelf`) : say("架子是空的", "The shelf is empty"),
  };
}
