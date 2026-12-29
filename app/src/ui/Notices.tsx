// 通知页：勿扰的时段，每个工具怎么提醒，有谁在等时屏幕边缘亮不亮。
import { platform } from "nsh";
import { type NoticeWay, pref, setPref } from "../prefs";
import { glows, setGlow } from "../settings";
import { pageColors } from "../state";
import { t } from "../text";
import { type Tool, tools } from "../tools";
import { glow } from "./Glow";
import { Choice, Line, Toggle } from "./parts";
import { PrefToggle } from "./Pref";
import { Badge } from "./RowIcon";
import { Section } from "./Settings";

const HALVES = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
/** 要过通知权限的，和后台一直在的，才可能来提醒。 */
const speaks = (tool: Tool) => tool.enabled && !tool.problem && tool.permissions?.some((one) => one.name === "notifications");

export function Notices() {
  const c = pageColors;
  const time = (name: "hushFrom" | "hushTo") => (
    <Choice colors={c()} label={t(`notices.${name}`)} value={pref(name)} options={[...new Set([...HALVES, pref(name)])].sort().map((value) => ({ value, title: value }))} onChange={(next) => setPref(name, next)} />
  );
  const set = (tool: string, way: NoticeWay | "system") => {
    const { [tool]: _, ...rest } = pref("notices");
    setPref("notices", way === "system" ? rest : { ...rest, [tool]: way });
  };
  const ways = () => (["system", "quiet", "toast", "off"] as const).map((value) => ({ value, title: t(`notices.${value}`) }));
  return (
    <>
      <Section>
        <PrefToggle name="hush" note={t("notices.hushNote")} />
        <If when={pref("hush")}>
          <Line colors={c()} title={t("notices.hushFrom")}>{time("hushFrom")}</Line>
          <Line colors={c()} title={t("notices.hushTo")}>{time("hushTo")}</Line>
        </If>
        <If when={platform.os === "macos"}>
          <Line colors={c()} find="settings.glow" title={t("settings.glow")} note={t("settings.glowNote")}>
            <Toggle label={t("settings.glow")} on={glows()} onChange={(on) => { setGlow(on); if (on) glow(); }} />
          </Line>
        </If>
      </Section>
      <Section title={t("notices.tools")}>
        <Each of={tools().filter(speaks)} key={(tool) => tool.id}>
          {(tool) => (
            <Line colors={c()} icon={<Badge size={24} color={tool()} icon={tool().commands[0]?.icon} />} title={tool().name}>
              <Choice colors={c()} label={t("notices.of", { name: tool().name })} value={pref("notices")[tool().id] ?? "system"} options={ways()} onChange={(next) => set(tool().id, next)} />
            </Line>
          )}
        </Each>
        <If when={!tools().some(speaks)}><Line colors={c()} title={t("notices.none")} /></If>
      </Section>
    </>
  );
}
