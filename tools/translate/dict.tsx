// 系统词典：查一个词、念出来。小窗、查词典、翻译台都用它。不联网。
import { program, type Running } from "atlas-sdk";
import { effect, signal, Text, View } from "nsh";
import { type Entry, parse } from "./entry";

export async function lookUp(word: string): Promise<Entry | null> {
  const text = word.trim() ? await program.json<string | null>("dict", ["look", word], { seconds: 10 }) : null;
  return text === null ? null : parse(text);
}

/** 跟着字查，停一下再查，旧的不盖新的。`undefined` 是还没查，`null` 是词典里没有。 */
export function meaning(word: () => string) {
  const entry = signal<Entry | null | undefined>(undefined);
  let round = 0;
  effect(() => {
    const now = word().trim();
    const mine = ++round;
    entry.set(undefined);
    if (now) setTimeout(() => mine === round && void lookUp(now).then((found) => mine === round && entry.set(found), () => mine === round && entry.set(null)), 120);
  });
  return entry;
}

export const openInDictionary = (word: string) => program.run("open-dict", [word]);

let mouth: Running | undefined;
/** 正在念哪段字。 */
export const speaking = signal("");
/** 念出来；正在念这一段就停。`language` 空着时当成英文。 */
export async function speak(text: string, language: string): Promise<void> {
  const again = speaking() === text;
  void mouth?.stop(); // 念到一半不想听了，再按一下
  mouth = undefined;
  speaking.set(again ? "" : text);
  if (again) return;
  const one = await program.start("dict", ["say"], { message() {}, end: () => mouth === one && speaking.set("") });
  mouth = one;
  await one.send({ text, language: language || "en" });
}

/** 一个词的释义。`line` 是行高，稿纸上要和横线对齐。 */
export function Meaning(props: { entry: Entry; color: string; sub: string; line?: number }) {
  return (
    <View style={{ gap: props.line ? 0 : 6 }}>
      <If when={props.entry.sound}><Text style={{ fontSize: 13, lineHeight: props.line ?? 18, color: props.sub }}>{props.entry.sound}</Text></If>
      <Each of={props.entry.lines} key="index">
        {(line) => <Text style={{ fontSize: props.line ? 15 : 14, lineHeight: props.line ?? 21, userSelect: "text", paddingLeft: /^[①-⑳▸•]/.test(line()) ? 14 : 0, color: /^▸/.test(line()) ? props.sub : props.color }}>{line()}</Text>}
      </Each>
    </View>
  );
}
