// 在别的应用里用鼠标选中文字后，旁边出现的几个小图标。默认关，用户在设置里打开。
// 点了图标，文字才交给那个工具。
import { Shell } from "atlas-native";
import { platform, signal, Storage, View } from "nsh";
import { Menu, Window, type WindowRef } from "nsh/desktop";
import { run, takers } from "../runner";
import { colors, glass, pageColors } from "../state";
import { t } from "../text";
import { commands } from "../tools";
import { openGuide } from "./AccessibilityGuide";
import { Button, Line, Toggle } from "./parts";
import { displayAt, onScreen } from "./place";
import { Badge } from "./RowIcon";

const KEY = "picks";
const MOST = 5;
const STAY_MS = 6000;
const [SLOT, PAD] = [34, 4];
const usual = ["atlas.translate/translate", "atlas.speak/read"];
const picks = signal<{ on: boolean; commands: string[] }>({ on: false, commands: usual });
/** 挑了的，现在能用的。 */
const shown = () => {
  const can = takers("");
  return picks().commands.flatMap((id) => can.find((one) => one.id === id) ?? []);
};

function change(next: Partial<ReturnType<typeof picks>>): void {
  picks.update((now) => ({ ...now, ...next }));
  void Storage.setItem(KEY, JSON.stringify(picks()));
}
export async function loadPicks(): Promise<void> {
  const saved = await Storage.getItem(KEY);
  if (saved) picks.set({ ...picks(), ...(JSON.parse(saved) as object) });
  if (picks().on) Shell.watchPicks(true);
}

let bar: WindowRef | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
const text = signal("");
const size = () => ({ width: shown().length * SLOT + PAD * 2, height: SLOT + PAD * 2 });

const pointer = () => {
  const at = Shell.pointer();
  const height = displayAt()?.bounds.size.height ?? 0;
  return at.screen < 0 ? { x: at.x, y: platform.os === "macos" ? height - at.y : at.y } : onScreen(at);
};
const hide = () => {
  clearTimeout(timer);
  bar?.hide();
  text.set("");
};
/** 又按了鼠标。按在小图标上不算，不然还没松开它就没了。 */
export function pickOver(): void {
  if (!text()) return;
  const [at, box] = [pointer(), bar?.state()?.bounds];
  if (box && at.x >= box.origin.x && at.x < box.origin.x + box.size.width && at.y >= box.origin.y && at.y < box.origin.y + box.size.height) return;
  hide();
}
export function picked(found: string): void {
  if (!picks().on || !shown().length) return;
  text.set(found);
  bar ??= Window.open(() => <Bar />, {
    id: "picks", kind: "popup", focusable: false, activate: false, closeOnBlur: false, closeOnEscape: false, transparent: true, shadow: false, defaultSize: size(),
  });
  const [at, area] = [pointer(), displayAt()?.visibleBounds];
  if (area) {
    const { width, height } = size();
    const x = Math.min(Math.max(at.x + 8, area.origin.x + 8), area.origin.x + area.size.width - width - 8);
    const above = at.y - height - 12;
    bar.setBounds({ origin: { x, y: above > area.origin.y ? above : at.y + 20 }, size: { width, height } });
  }
  bar.show();
  clearTimeout(timer);
  timer = setTimeout(hide, STAY_MS);
}

export function Bar() {
  return (
    <View role="toolbar" accessibilityLabel={t("picks.title")} style={{ flex: 1, padding: PAD, flexDirection: "row", ...glass(), borderRadius: 13 }}>
      <Each of={shown()} key={(one) => one.id}>
        {(command) => (
          <View
            role="button"
            accessibilityLabel={command().title}
            onPress={() => {
              const [id, given] = [command().id, text()];
              hide();
              run(id, { text: given });
            }}
            hoverStyle={{ backgroundColor: colors().selected }}
            style={{ width: SLOT, height: SLOT, borderRadius: 9, alignItems: "center", justifyContent: "center" }}
          >
            <Badge size={22} color={commands().get(command().id)?.tool ?? "indigo"} icon={command().icon} />
          </View>
        )}
      </Each>
    </View>
  );
}

/** 设置里的两行。 */
export function PickSetting() {
  const choose = () =>
    void Menu.popup(takers("").map((one) => {
      const on = picks().commands.includes(one.id);
      return {
        label: `${commands().get(one.id)?.tool.name ?? ""}  ${one.title}`, checked: on, enabled: on || shown().length < MOST,
        onSelect: () => change({ commands: on ? picks().commands.filter((id) => id !== one.id) : [...shown().map((o) => o.id), one.id] }),
      };
    }));
  const turn = (on: boolean) => {
    change({ on });
    Shell.watchPicks(on);
    if (on && Shell.accessibility() === "none") openGuide();
  };
  return (
    <>
      <Line colors={pageColors()} title={t("picks.title")} note={t("picks.note")}>
        <Toggle label={t("picks.title")} on={picks().on} onChange={turn} />
      </Line>
      <If when={picks().on}>
        <Line colors={pageColors()} title={t("picks.which")} note={shown().map((one) => one.title).join(t("guide.and")) || t("picks.none")}>
          <Button colors={pageColors()} title={t("picks.choose")} onPress={choose} />
        </Line>
      </If>
    </>
  );
}
