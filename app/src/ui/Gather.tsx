// 跑一条“连着做”以前，把要的凑齐：选中的文字和文件自己取，“每次问我”的在小窗里填。
import { Shell } from "atlas-native";
import { signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { type Need } from "../chains";
import type { Chain } from "../prefs";
import { pageColors } from "../state";
import { t } from "../text";
import { Value } from "./ChainSteps";
import { Act, Acts, BARE, Dialog } from "./Dialog";
import { opensAt } from "./place";
import { notify } from "./Toast";

const WIDE = 460;
/** 用户不填了、没选东西，返回 `null`，不接着做。 */
export async function gather(chain: Chain, needs: Need[]): Promise<Record<string, unknown> | null> {
  const have: Record<string, unknown> = {};
  if (needs.some((one) => one.from === "text")) {
    const text = await Shell.selectedText();
    if (!text) {
      notify(t("chains.noText"), true);
      return null;
    }
    have.text = text;
  }
  if (needs.some((one) => one.from === "files")) {
    const files = await Shell.selectedFiles();
    if (!files.length) {
      notify(t("chains.noFiles"), true);
      return null;
    }
    have.files = files;
  }
  const asks = needs.filter((one) => one.from === "ask");
  if (!asks.length) return have;
  return new Promise((resolve) => {
    let done: Record<string, unknown> | null = null;
    const opened = Window.open(() => <Form chain={chain} asks={asks} cancel={() => opened.close()} go={(filled) => { done = { ...have, ...filled }; opened.close(); }} />, {
      id: "gather", kind: "panel", title: chain.name || t("chains.unnamed"), ...BARE, defaultSize: { width: WIDE, height: 200 }, sizeToContent: "height",
      defaultPosition: opensAt({ width: WIDE, height: 200 }),
    });
    opened.on("close", () => resolve(done));
    opened.focus();
  });
}

export function Form(props: { chain: Chain; asks: Need[]; cancel: () => void; go: (filled: Record<string, unknown>) => void }) {
  const c = pageColors;
  const filled = signal<Record<string, unknown>>(Object.fromEntries(props.asks.flatMap(({ key, field }) => {
    const first = field.default ?? (field.type === "choice" ? field.options[0] : field.type === "switch" ? false : undefined);
    return first === undefined || first === null ? [] : [[key, first]];
  })));
  /** 必须填的还空着，就先不做。 */
  const lacking = () => props.asks.some(({ key, field }) => !field.optional && (filled()[key] === undefined || filled()[key] === "" || (Array.isArray(filled()[key]) && !(filled()[key] as unknown[]).length)));
  const missed = signal(false);
  const go = () => (lacking() ? missed.set(true) : props.go(filled()));
  return (
    <Dialog width={WIDE}>
      <View role="group" style={{ padding: 22, gap: 16 }}>
        <Text role="header" style={{ fontSize: 15, fontWeight: 700, color: c().text }}>{props.chain.name || t("chains.unnamed")}</Text>
        <Each of={props.asks} key={(one) => one.key}>
          {(one, i) => (
            <View style={{ gap: 6 }}>
              <Text style={{ fontSize: 13, color: c().text }}>{one().field.title}</Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}><Value field={one().field} value={filled()[one().key]} focus={i() === 0} onChange={(value) => filled.update((all) => ({ ...all, [one().key]: value }))} /></View>
            </View>
          )}
        </Each>
        <Acts note={missed() && lacking() ? t("chains.fillAll") : undefined}>
          <Act colors={c()} title={t("card.cancel")} onPress={props.cancel} />
          <Act colors={c()} title={t("chains.go")} strong onPress={go} />
        </Acts>
      </View>
    </Dialog>
  );
}
