// 系统词典给的是一整段没有换行的字，这里分成几行，好读。
export interface Entry {
  word: string;
  /** 音标或拼音。 */
  sound: string;
  /** 一行一个意思。 */
  lines: string[];
}
/** 在这些记号前面换行：圈号、序号、词性、例句的三角。 */
const BREAK = /\s*(?=[①-⑳▸•])|\s+(?=(?:[A-H]\.|\d{1,2}(?:\.|\s(?=[a-z(])))\s*\S)|\s+(?=(?:noun|verb|adjective|adverb|preposition|conjunction|pronoun|exclamation|determiner|transitive verb|intransitive verb|PHRASES|PHRASAL VERBS|DERIVATIVES|ORIGIN)\b)/;

export function parse(text: string): Entry {
  const parts = text.replace(/\s+/g, " ").trim().split("|");
  const [word = "", sound = ""] = parts.length >= 3 ? parts : [parts[0]!.split(" ")[0], ""];
  const body = parts.length >= 3 ? parts.slice(2).join("|") : parts.join("|").slice(word.length);
  const lines: string[] = [];
  for (const line of body.split(BREAK).map((l) => l.trim()).filter(Boolean)) {
    if (/^[A-H]\.$/.test(lines.at(-1) ?? "")) lines.push(`${lines.pop()} ${line}`); // 光一个序号，和后面的词性写一行
    else lines.push(line);
  }
  return { word: word.trim(), sound: sound.trim(), lines };
}
/** 第一个意思，放在一行里。只有词性的那行和后面的并在一起。 */
export function gist(entry: Entry): string {
  let line = "";
  for (const next of entry.lines) {
    line = line ? `${line} ${next}` : next;
    if (line.length > 14 || /\p{Script=Han}{2}/u.test(line)) break;
  }
  return line.length > 90 ? `${line.slice(0, 89)}…` : line;
}

/** 该查词典，不该当句子翻：一两个外文词，或者四个字以内的中文。 */
export const isWord = (text: string) => /^(?:\p{Script=Han}{1,4}|[\p{Script=Latin}\p{Script=Cyrillic}'’-]{2,30}(?: [\p{Script=Latin}\p{Script=Cyrillic}'’-]{1,30})?)$/u.test(text.trim());
