// 应用市场里的“常用工具”和几组搭好的。总表里有官方新挑的就用新的，没有用这里的。
import type { Offer, Picked } from "./market";
import { t } from "./text";

const mine = (names: string) => names.split(" ").map((name) => `atlas.${name}`);
/** 第一组是“常用工具”，后面几组按要做的事搭。 */
export const ours = (): Picked[] => [
  { title: t("picks.everyday"), note: t("picks.everydayNote"), symbol: "star", tools: mine("clipboard windows capture snippets translate sysmon calendar todo") },
  { title: t("picks.smooth"), note: t("picks.smoothNote"), symbol: "hand.point.up.left", tools: mine("scroll switcher inputsource dockpeek toggles") },
  { title: t("picks.images"), note: t("picks.imagesNote"), symbol: "paintpalette", tools: mine("colorpick imgsmall imgconvert ocr pdf") },
  { title: t("picks.meeting"), note: t("picks.meetingNote"), symbol: "video", tools: mine("record meeting livecaption prompter keyshow") },
  { title: t("picks.code"), note: t("picks.codeNote"), symbol: "chevron.left.forwardslash.chevron.right", tools: mine("json ports hosts regex agents") },
];

/** 每组里市场上真有的那几个；一组剩不到两个就不摆。 */
export function shelves(given: Picked[] | undefined, offers: Offer[]): (Picked & { offers: Offer[] })[] {
  return (given?.length ? given : ours())
    .map((one) => ({ ...one, offers: one.tools.flatMap((id) => offers.find((offer) => offer.id === id) ?? []) }))
    .filter((one) => one.offers.length > 1);
}
