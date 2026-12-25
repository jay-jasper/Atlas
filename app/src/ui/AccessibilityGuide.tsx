// 带用户去系统设置里允许"控制其他应用"。单独一个小窗，因为一点系统设置，主面板就会关。
import { Shell } from "atlas-native";
import { cleanup, signal, Text, View } from "nsh";
import { Window, type WindowRef } from "nsh/desktop";
import { t } from "nsh/i18n";
import { windowColors } from "../state";
import { tools } from "../tools";
import { Button, Buttons, Dark, systemDark } from "./parts";

let guideWindow: WindowRef | undefined;

export function openGuide(): void {
  if (guideWindow?.state()) return void guideWindow.focus();
  guideWindow = Window.open(() => <Guide close={() => guideWindow?.close()} />, {
    id: "accessibility", kind: "panel", title: t("guide.title"), level: "floating", sizeToContent: "height",
    defaultSize: { width: 420, height: 420 }, closeOnBlur: false,
  });
}

/** 要先让 Atlas 控制其他应用的权限。 */
export const NEEDS = ["windows.control", "text.insert", "text.triggers"];
const STEPS = ["guide.step1", "guide.step2", "guide.step3"] as const;

export function Guide(props: { close: () => void }) {
  const state = signal(Shell.accessibility() as "all" | "some" | "none");
  const timer = setInterval(() => state.set(Shell.accessibility() as "all" | "some" | "none"), 1000);
  cleanup(() => clearInterval(timer));
  const who = () => tools().filter((tool) => tool.permissions?.some((p) => NEEDS.includes(p.name))).map((tool) => tool.name).join(t("guide.and"));
  return (
    <Dark.Provider value={systemDark}>
    <View style={{ width: 420, padding: 20, gap: 16, backgroundColor: windowColors().panel }}>
      <Text style={{ fontSize: 15, fontWeight: 600, color: windowColors().text }}>{t("guide.why", { tools: who() })}</Text>
      <If when={state() !== "all"}>
        <View style={{ gap: 8 }}>
          <Each of={STEPS} key={(step) => step}>
            {(step, index) => <Text style={{ fontSize: 13, color: windowColors().text }}>{`${index() + 1}. ${t(step())}`}</Text>}
          </Each>
        </View>
        <Text style={{ fontSize: 12, color: windowColors().sub }}>{t("guide.warning")}</Text>
      </If>
      <Text role="status" accessibilityLiveRegion="polite" style={{ fontSize: 13, fontWeight: 600, color: windowColors().text }}>{t(`guide.is.${state()}`)}</Text>
      <Buttons>
        <Button colors={windowColors()} title={t(state() === "all" ? "install.close" : "guide.later")} onPress={props.close} />
        <If when={state() !== "all"}>
          <Button colors={windowColors()} title={t("guide.open")} primary onPress={() => void Shell.askAccessibility()} />
        </If>
      </Buttons>
    </View>
    </Dark.Provider>
  );
}
