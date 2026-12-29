// 收进来的东西从哪来：文件、网址，还是某个应用里的文字。
import { here } from "../shared/paths";
import type { Todo } from "./plan";

export interface From { source: string; name: string }
export type Kind = "file" | "link" | "app" | "";
export const kindOf = ({ source }: Pick<Todo, "source">): Kind => (/^https?:\/\//.test(source) ? "link" : source.startsWith("app:") ? "app" : source ? "file" : "");
const hostOf = (link: string) => link.split("/")[2]!.replace(/^www\./, "");
/** 收的就是网址，不是网页上的一段文字。 */
export const isLink = (t: Pick<Todo, "source" | "sourceName">) => kindOf(t) === "link" && t.sourceName === hostOf(t.source);
export const fromText = (t: Pick<Todo, "source" | "sourceName">) => (kindOf(t) === "file" ? here.nameOf(t.source) : t.sourceName || t.source.replace(/^app:/, ""));

const LONGEST = 200;
/** 一段文字：第一行当要做的事，放不下的整段留在备注里。 */
export function sorted(got: { text?: string; files?: string[] }, from: From | null): { title: string; memo: string; source: string; sourceName: string }[] {
  if (got.files?.length) return got.files.map((path) => ({ title: here.nameOf(path), memo: "", source: path, sourceName: "" }));
  const text = got.text?.trim() ?? "";
  if (!text) return [];
  if (/^https?:\/\/\S+$/.test(text)) return [{ title: from?.source === text ? from.name : text, memo: "", source: text, sourceName: hostOf(text) }];
  const title = text.split("\n")[0]!.trim().slice(0, LONGEST);
  return [{ title, memo: title === text ? "" : text, source: from?.source ?? "", sourceName: from?.name ?? "" }];
}
