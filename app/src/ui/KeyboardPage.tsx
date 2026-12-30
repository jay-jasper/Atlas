// 键盘页：在搜索面板里按键怎么走，打开时切到哪个输入法。
import { Shell } from "atlas-native";
import { platform, resource, Text } from "nsh";
import { pref } from "../prefs";
import { pageColors } from "../state";
import { t, words } from "../text";
import { openGuide } from "./AccessibilityGuide";
import { Button, Keys, Line } from "./parts";
import { PrefChoice } from "./Pref";
import { Section } from "./Settings";

const mac = platform.os === "macos";
const FIXED = [["mod+k", "keys.more"], ["mod+e", "keys.edit"], ["mod+1", "keys.nth"], ["tab", "keys.tab"], ["up", "keys.past"], ["mod+enter", "keys.reveal"], ["mod+t", "keys.hand"], ["shift+down", "keys.take"], ["mod+o", "keys.openWith"], ...(mac ? [["mod+y", "keys.look"] as const] : [])] as const;

export function Keyboard() {
  const all = resource(() => Shell.keyboards().catch(() => []));
  const names = (): [string, string][] => [["", t("keyboard.keep")], ...(mac ? [["english", t("keyboard.english")] as [string, string]] : []), ...(all() ?? []).map(([id, name]): [string, string] => [id!, name!])];
  return (
    <>
      <Section>
        <PrefChoice name="escape" options={[["back", t("escape.back")], ["close", t("escape.close")]]} />
        <PrefChoice name="home" note={t("pref.homeNote")} options={[[0, t("home.now")], [30, t("home.seconds", { count: 30 })], [60, t("home.minutes", { count: 1 })], [180, t("home.minutes", { count: 3 })], [300, t("home.minutes", { count: 5 })], [-1, t("home.never")]]} />
        <PrefChoice name="moves" options={[["none", t("moves.arrows")], ["emacs", words("⌃N ⌃P")], ["vim", words("⌃J ⌃K")]]} />
        <If when={mac}><PrefChoice name="keyboard" note={t("pref.keyboardNote")} options={names()} /></If>
      </Section>
      <If when={mac}>
        <Section>
          <PrefChoice
            name="twice"
            note={t("pref.twiceNote")}
            options={[["", t("twice.off")], ["cmd", "⌘ ⌘"], ["alt", "⌥ ⌥"], ["ctrl", "⌃ ⌃"], ["shift", "⇧ ⇧"]]}
            after={(next) => { if (next && Shell.accessibility() === "none") openGuide(); }}
          >
            <If when={pref("twice") && Shell.accessibility() === "none"}><Button colors={pageColors()} title={t("tool.allow")} onPress={openGuide} /></If>
          </PrefChoice>
        </Section>
      </If>
      <Section title={t("keys.title")}>
        <Each of={FIXED} key={([keys]) => keys}>
          {(one) => <Line colors={pageColors()} title={t(one()[1])}><Keys colors={pageColors()} keys={one()[0]} /></Line>}
        </Each>
      </Section>
      <Text style={{ fontSize: 12, color: pageColors().sub }}>{t("keys.note")}</Text>
    </>
  );
}
