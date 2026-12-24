import { Shell, Tools } from "atlas-native";
import { appInfo, colorScheme, keymap, resource, screenReaderEnabled, Scroll, signal, Text, View } from "nsh";
import { ShortcutInput } from "nsh/base";
import { FileDialog, Window, type WindowRef } from "nsh/desktop";
import { t } from "nsh/i18n";
import {
  changeShortcut, chinese, chooseLanguage, englishKeyboard, type Language, language, loadLoginItem, openAtLogin, opensAtLogin, shortcut, shortcutTaken,
  useEnglishKeyboard,
} from "../settings";
import { hotkeyProblem } from "../hotkeys";
import { developer, reload, setDeveloper } from "../developer";
import { chooseTheme, currentTheme, windowColors } from "../state";
import { colorsOf, type Scheme, THEME_IDS, type ThemeId } from "../theme";
import { fromNative, tools } from "../tools";
import { NEEDS } from "./AccessibilityGuide";
import { HotkeyLine } from "./HotkeyLine";
import { openInstall } from "./Install";
import { Button, Heading, Line, Toggle } from "./parts";
import { PermissionLine, permissionName } from "./Permissions";
import { SyncLine } from "./SyncLine";

const PAGES = ["general", "shortcuts", "themes", "permissions", "developer"] as const;
type Page = (typeof PAGES)[number];

let settingsWindow: WindowRef | undefined;

export function openSettings(): void {
  void loadLoginItem();
  if (settingsWindow?.state()) return settingsWindow.focus();
  settingsWindow = Window.open(() => <Settings />, {
    id: "settings", title: t("settings.title"), defaultSize: { width: 820, height: 640 }, minSize: { width: 640, height: 420 },
    defaultPosition: "center",
  });
  settingsWindow.focus();
}

export function Settings() {
  const page = signal<Page>("general");
  return (
    <View style={{ flex: 1, flexDirection: "row", backgroundColor: windowColors().panel }}>
      <View role="tablist" style={{ width: 180, padding: 12, gap: 4, backgroundColor: windowColors().shore }}>
        <Each of={PAGES}>
          {(id) => (
            <View
              role="tab"
              accessibilityState={{ selected: page() === id() }}
              onPress={() => page.set(id())}
              style={{
                height: 32, paddingHorizontal: 12, borderRadius: 8, justifyContent: "center",
                backgroundColor: page() === id() ? windowColors().selected : "transparent",
              }}
            >
              <Text style={{ fontSize: 13, color: windowColors().text }}>{t(`settings.${id()}`)}</Text>
            </View>
          )}
        </Each>
      </View>
      <Scroll style={{ flex: 1 }}>
        <View style={{ padding: 24, gap: 24 }}>
          <Text role="header" style={{ fontSize: 20, fontWeight: 600, color: windowColors().text }}>{t(`settings.${page()}`)}</Text>
          <If when={page() === "general"}><General /></If>
          <If when={page() === "shortcuts"}><Shortcuts /></If>
          <If when={page() === "themes"}><Themes /></If>
          <If when={page() === "permissions"}><Permissions /></If>
          <If when={page() === "developer"}><Developer /></If>
        </View>
      </Scroll>
    </View>
  );
}

function General() {
  const refused = signal(false);
  const languages: Language[] = ["system", "zh", "en"];
  return (
    <View style={{ gap: 12 }}>
      <Line colors={windowColors()} title={t("settings.login")} note={refused() ? t("settings.loginRefused") : undefined}>
        <Toggle label={t("settings.login")} on={opensAtLogin()} onChange={async (on) => refused.set(!(await openAtLogin(on)))} />
      </Line>
      <Line colors={windowColors()} title={t("settings.language")}>
        <View role="radiogroup" accessibilityLabel={t("settings.language")} style={{ flexDirection: "row", gap: 4 }}>
          <Each of={languages}>
            {(id) => (
              <View
                role="radio"
                accessibilityState={{ checked: language() === id() }}
                onPress={() => chooseLanguage(id())}
                style={{
                  height: 28, paddingHorizontal: 12, borderRadius: 8, justifyContent: "center",
                  backgroundColor: language() === id() ? windowColors().selected : "transparent",
                }}
              >
                <Text style={{ fontSize: 13, color: windowColors().text }}>{t(`language.${id()}`)}</Text>
              </View>
            )}
          </Each>
        </View>
      </Line>
      <Line colors={windowColors()} title={t("settings.english")} note={t("settings.englishNote")}>
        <Toggle label={t("settings.english")} on={englishKeyboard()} onChange={useEnglishKeyboard} />
      </Line>
      <SyncLine />
      <Missing />
      <Line colors={windowColors()} title={t("settings.version")}>
        <Text style={{ fontSize: 13, color: windowColors().sub }}>{appInfo().version ?? ""}</Text>
      </Line>
    </View>
  );
}

/** 随 Atlas 一起来、现在没装的工具，从这里装回来。 */
function Missing() {
  const official = resource(chinese, async (zh) => Promise.all(((await Tools.official()) ?? []).map(async (folder) => fromNative(await Tools.inspect(folder, zh)))));
  const missing = () => (official() ?? []).filter((tool) => !tool.problem && !tools().some((one) => one.id === tool.id));
  return (
    <Each of={missing()} key={(tool) => tool.id}>
      {(tool) => (
        <Line colors={windowColors()} title={tool().name} note={t("settings.notInstalled")}>
          <Button colors={windowColors()} title={t("settings.install")} onPress={() => void openInstall([tool().folder!])} />
        </Line>
      )}
    </Each>
  );
}

function Shortcuts() {
  const refused = signal("");
  const note = () => {
    if (refused()) return t("shortcut.refused", { keys: keymap.label(refused()) });
    return shortcutTaken() ? t("shortcut.taken") : undefined;
  };
  // 没设上的排最前面
  const lines = () =>
    tools()
      .filter((tool) => tool.enabled && !tool.problem)
      .flatMap((tool) => tool.commands.map((command) => ({ tool: tool.id, command })))
      .sort((a, b) => Number(!hotkeyProblem(a.command.id)) - Number(!hotkeyProblem(b.command.id)));
  return (
    <View style={{ gap: 4 }}>
    <Line colors={windowColors()} title={t("shortcut.open")} note={note()}>
      <ShortcutInput
        accessibilityLabel={t("shortcut.open")}
        placeholder={t("shortcut.record")}
        value={shortcut()}
        class="text-sm focus:border-2 focus:border-blue-600"
        onChange={async ({ value }) => refused.set((await changeShortcut(value)) ? "" : value)}
        style={{
          height: 32, minWidth: 120, paddingHorizontal: 12, borderRadius: 8, justifyContent: "center", backgroundColor: windowColors().shore,
        }}
      />
    </Line>
    <If when={screenReaderEnabled() && lines().some((l) => l.command.hotkey?.startsWith("ctrl+alt+"))}>
      <Text style={{ fontSize: 13, color: windowColors().text }}>{t("shortcut.voiceOver")}</Text>
    </If>
    <Each of={lines()} key={(l) => l.command.id}>
      {(line) => <HotkeyLine tool={line().tool} command={line().command} colors={windowColors()} />}
    </Each>
    </View>
  );
}

function Themes() {
  return (
    <View role="radiogroup" accessibilityLabel={t("settings.themes")} style={{ flexDirection: "row", flexWrap: "wrap", gap: 16 }}>
      <Each of={THEME_IDS}>{(id) => <ThemeCard id={id()} />}</Each>
    </View>
  );
}

function ThemeCard(props: { id: ThemeId }) {
  const c = () => colorsOf(props.id, colorScheme() as Scheme);
  const chosen = () => currentTheme() === props.id;
  return (
    <View
      role="radio"
      accessibilityLabel={t(`theme.${props.id}`)}
      accessibilityState={{ checked: chosen() }}
      onPress={() => chooseTheme(props.id)}
      style={{ width: 176, gap: 8 }}
    >
      <View
        style={{
          height: 104, padding: 10, gap: 8, borderRadius: 12, backgroundColor: c().panel,
          borderWidth: chosen() ? 3 : 1, borderColor: chosen() ? windowColors().text : windowColors().selected,
        }}
      >
        <View style={{ height: 14, width: 84, borderRadius: 4, backgroundColor: c().selected }} />
        <View style={{ flex: 1, borderRadius: 8, padding: 8, flexDirection: "row", gap: 10, backgroundColor: c().water }}>
          <View style={{ flex: 1, borderRadius: 12, borderWidth: 3, borderColor: c().shore, backgroundColor: c().land }} />
          <View style={{ flex: 1, borderRadius: 14, borderWidth: 3, borderColor: c().shore, backgroundColor: c().land }} />
        </View>
      </View>
      <Text style={{ fontSize: 13, color: windowColors().text }}>
        {chosen() ? t("theme.current", { name: t(`theme.${props.id}`) }) : t(`theme.${props.id}`)}
      </Text>
    </View>
  );
}

function Permissions() {
  const byTool = signal(true);
  const all = () => tools().flatMap((tool) => (tool.permissions ?? []).map((permission) => ({ tool, permission })));
  /** 系统还让 Atlas 控制其他应用，但已经没有工具在用。 */
  const unused = () => !all().some((l) => NEEDS.includes(l.permission.name) && l.permission.decision === "allowed") && Shell.accessibility() !== "none";
  const groups = () => {
    const found = new Map<string, ReturnType<typeof all>>();
    for (const one of all()) {
      const key = byTool() ? one.tool.name : permissionName(one.permission.name);
      found.set(key, [...(found.get(key) ?? []), one]);
    }
    return [...found].map(([title, lines]) => ({ title, lines }));
  };
  return (
    <View style={{ gap: 20 }}>
      <View style={{ flexDirection: "row" }}>
        <Button colors={windowColors()} title={t(byTool() ? "permission.byPermission" : "permission.byTool")} onPress={() => byTool.update((on) => !on)} />
      </View>
      <If when={unused()}>
        <Text style={{ fontSize: 13, color: windowColors().text }}>{t("permission.unused", { permission: permissionName("windows.control") })}</Text>
      </If>
      <Each of={groups()} key={(g) => g.title}>
        {(group) => (
          <View style={{ gap: 4 }}>
            <Heading colors={windowColors()}>{group().title}</Heading>
            <Each of={group().lines} key={(l) => `${l.tool.id} ${l.permission.name}`}>
              {(line) => <PermissionLine tool={line().tool} permission={line().permission} colors={windowColors()} showTool={!byTool()} />}
            </Each>
          </View>
        )}
      </Each>
      <If when={all().length === 0}>
        <Text style={{ fontSize: 15, color: windowColors().text }}>{t("permission.none")}</Text>
      </If>
    </View>
  );
}

function Developer() {
  const choose = async () => {
    const folder = await FileDialog.openFolder({ title: t("developer.choose") });
    if (folder) await openInstall([folder]);
  };
  return (
    <View style={{ gap: 12 }}>
      <Line colors={windowColors()} title={t("developer.mode")} note={t("developer.risk")}>
        <Toggle label={t("developer.mode")} on={developer()} onChange={setDeveloper} />
      </Line>
      <If when={developer()}>
        <Line colors={windowColors()} title={t("developer.folder")} note={t("developer.folderNote")}>
          <Button colors={windowColors()} title={t("developer.choose")} onPress={() => void choose()} />
        </Line>
        <Each of={tools().filter((tool) => tool.source === "folder")} key={(tool) => tool.id}>
          {(tool) => (
            <Line colors={windowColors()} title={tool().name} note={tool().folder}>
              <Button colors={windowColors()} title={t("card.reload")} onPress={() => reload(tool().id)} />
            </Line>
          )}
        </Each>
      </If>
    </View>
  );
}
