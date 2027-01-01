// “AI”页几栏共用的零件，和“试一句”的结果。
import { Ai } from "atlas-native";
import { type JSX, signal, Text, View } from "nsh";
import { type Link, presetOf, reason } from "../ai";
import { pageColors } from "../state";
import { t } from "../text";
import { alpha } from "../theme";
import { Button, Heading } from "./parts";

/** 各家不一定许别人用标志，用它的头一个字。 */
export function Mark(props: { name: string; color?: string; size?: number }) {
  const size = () => props.size ?? 26;
  return (
    <View style={{ width: size(), height: size(), borderRadius: size() * 0.28, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: alpha("#FFFFFF", 0.16), backgroundColor: props.color ?? "#4B4F58" }}>
      <Text style={{ fontSize: size() * 0.5, fontWeight: 700, color: "#FFFFFF" }}>{props.name.trim().slice(0, 1).toUpperCase() || "?"}</Text>
    </View>
  );
}
export const colorOf = (one: Link) => presetOf(one.preset)?.color;
export const Note = (props: { children: string }) => <Text style={{ fontSize: 12, lineHeight: 18, color: pageColors().sub }}>{props.children}</Text>;
/** 刚发生了什么，读屏软件会念。 */
export const Said = (props: { children: string }) => <Text accessibilityLiveRegion="polite" style={{ fontSize: 12, lineHeight: 18, color: pageColors().text }}>{props.children}</Text>;
export function Part(props: { title: string; note?: string; children?: JSX.Element }) {
  return (
    <View style={{ gap: 9 }}>
      <View style={{ gap: 3 }}>
        <Heading colors={pageColors()}>{props.title}</Heading>
        <If when={props.note}>{(note) => <Note>{note()}</Note>}</If>
      </View>
      {props.children}
    </View>
  );
}

/** 停在哪一栏。 */
export const tab = signal<"mine" | "more" | "who" | "usage" | "door">("mine");
/** 正点开着的那一家。刚接好的自己打开，好让用户看一眼选了什么模型。 */
export const opened = signal<string | null>(null);
export function show(id: string): void {
  opened.set(id);
  tab.set("mine");
}

interface Tried { busy: boolean; ok: boolean; text: string; seconds: string }
/** 这次打开 Atlas 以来，每家试得怎样。问了什么、答了什么都不存。 */
const tries = signal<Record<string, Tried | undefined>>({});
export const triedOf = (id: string) => tries()[id];
export async function tryOne(id: string, text: string | null): Promise<void> {
  if (triedOf(id)?.busy) return;
  const put = (now: Tried | undefined) => tries.set({ ...tries(), [id]: now });
  put({ busy: true, ok: true, text: "", seconds: "" });
  const from = Date.now();
  try {
    const said = await Ai.tryOut(id, text);
    put({ busy: false, ok: true, text: said.trim(), seconds: ((Date.now() - from) / 1000).toFixed(1) });
  } catch (error) {
    const now = reason(error);
    put(now.why === "stopped" ? undefined : { busy: false, ok: false, text: now.text, seconds: "" });
  }
}
/** 答得怎样：一个点、多久、说了什么。 */
export function Answer(props: { id: string }) {
  return (
    <If when={triedOf(props.id)}>
      {(now) => (
        <If when={now().busy} else={
          <View style={{ gap: 5 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: now().ok ? "#30A46C" : "#E5484D" }} />
              <Said>{now().ok ? t("ai.tried", { seconds: now().seconds }) : t("ai.failedTry")}</Said>
            </View>
            <Text style={{ fontSize: 13, lineHeight: 20, userSelect: "text", color: pageColors().text }}>{now().text}</Text>
          </View>
        }>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <View style={{ flex: 1 }}><Said>{t("ai.asking")}</Said></View>
            <Button colors={pageColors()} title={t("ai.cancel")} onPress={() => Ai.giveUp()} />
          </View>
        </If>
      )}
    </If>
  );
}
