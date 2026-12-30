// 拿打的字还能去哪：上网搜、问 AI、翻译、查词典、找文件、翻剪贴板、市场。去哪几处、先后都由用户排。
import { openUrl, platform } from "nsh";
import { LOOKS_INSIDE } from "./only";
import { pref, setPref, withOne, without } from "./prefs";
import type { Row } from "./search";
import { chinese } from "./settings";
import { ENGINES, isEngine, searchUrl } from "./spot";
import { t } from "./text";
import { commands, tools } from "./tools";

const HEAD = "go:";
export const BUILT_IN = ["web", "dict", "files", ...(LOOKS_INSIDE ? ["inside"] : []), "market"];
/** 用户没选时，中文用必应，别的用 Google。 */
export const engineNow = (): keyof typeof ENGINES | "custom" => {
  const mine = pref("engine");
  if (mine === "custom" && isEngine(pref("engineUrl"))) return "custom";
  return mine === "auto" || mine === "custom" ? (chinese() ? "bing" : "google") : mine;
};
export const engineName = () => {
  const now = engineNow();
  if (now !== "custom") return ENGINES[now].name;
  return /^https?:\/\/(?:www\.)?([^/:]+)/i.exec(pref("engineUrl"))?.[1] ?? "";
};
export const searchWeb = (text: string) => {
  const now = engineNow();
  return openUrl(searchUrl(now === "custom" ? pref("engineUrl") : ENGINES[now].url, text.trim()));
};

/** 能接文字的命令，和能拿这几个字去搜的，都能放进来。 */
export const canGo = () => tools().filter((tool) => tool.enabled && !tool.problem).flatMap((tool) => tool.commands.filter((c) => c.accepts?.some((one) => one === "text" || one === "search")).map((c) => c.id));
/** 系统的词典只有 Mac 有；装了翻译工具，就用它的。 */
const hasDict = () => platform.os === "macos" && !canGo().includes("atlas.translate/look");
const works = (id: string) => (id === "dict" ? hasDict() : BUILT_IN.includes(id) || canGo().includes(id));
/** 默认就列着、但可能还没装的。 */
const ABSENT = { "atlas.chat/chat": "go.chat", "atlas.translate/translate": "go.translate", "atlas.translate/look": "go.dict", "atlas.clipboard/history": "go.clipboard", "atlas.snippets/search": "go.snippets" } as const;
const absentName = (id: string) => (id in ABSENT ? t(ABSENT[id as keyof typeof ABSENT]) : id);
export const placeName = (id: string) => (id === "web" ? t("go.web", { engine: engineName() }) : id === "files" ? t("go.files") : id === "inside" ? t("go.inside") : id === "market" ? t("go.market") : id === "dict" ? t("go.dict") : id in ABSENT ? absentName(id) : (commands().get(id)?.title ?? id));
/** 用户排的顺序。这个系统上做不到的不算；没装的留着，好让他知道。 */
export const listed = () => pref("elsewhere").filter((id) => id !== "inside" || LOOKS_INSIDE);
/** 现在用得上的，按用户排的顺序。没装的先跳过，装上就有。 */
export const places = () => listed().filter(works);

export const goRow = (id: string): Row => ({ id: HEAD + id, kind: "go", title: placeName(id), value: "" });
export const goRows = (): Row[] => places().map(goRow);
export const goOf = (row: Row) => row.id.slice(HEAD.length);
export const goesTo = (id: string) => pref("elsewhere").includes(id);
export const toggleGo = (id: string) => setPref("elsewhere", (goesTo(id) ? without : withOne)(pref("elsewhere"), id));
