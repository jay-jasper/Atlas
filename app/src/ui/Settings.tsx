import { Shell, Tools } from "atlas-native";
import { Input } from "nsh/base";
import { openUrl, appInfo, colorScheme, keymap, resource, screenReaderEnabled, Scroll, signal, Text, View } from "nsh";
import { TitleBar } from "nsh/base";
import { FileDialog, Window, type WindowRef } from "nsh/desktop";
import { t } from "../text";
import { folders, setFolders } from "../search";
import {
  changeShortcut, chinese, chooseLanguage, englishKeyboard, type Language, language, loadLoginItem, openAtLogin, opensAtLogin, shortcut, shortcutTaken,
  useEnglishKeyboard,
} from "../settings";
import { type Style, STYLES } from "../home";
import { hotkeyProblem } from "../hotkeys";
import { developer, reload, setDeveloper } from "../developer";
import { chooseTheme, currentTheme, windowColors } from "../state";
import { alpha, colorsOf, contrast, type Scheme, THEME_IDS, type ThemeId } from "../theme";
import { chooseStyle, fromNative, homeStyle, seen, tools } from "../tools";
import { NEEDS } from "./AccessibilityGuide";
import { HotkeyLine } from "./HotkeyLine";
import { autoUpdate, fetchFromGithub, reasonOf, repoOf, setAutoUpdate } from "../market";
import { lookForUpdate, newVersion, restartToUpdate, type UpdateState, updateState, updateUrl } from "../update";
import { openInstall } from "./Install";
import { fieldStyle, accent, Button, Choice, Dark, Group, Heading, KeyField, Line, Symbol, Toggle, systemDark } from "./parts";
import { PermissionLine, permissionName } from "./Permissions";
import { SyncLine } from "./SyncLine";

const PAGES = ["general", "shortcuts", "themes", "permissions", "developer"] as const;
type Page = (typeof PAGES)[number];

let settingsWindow: WindowRef | undefined;

const SIDEBAR = 200;
const BAR = 52;
/** 侧栏里每页的图标和底色，和"系统设置"一样。 */
const LOOKS: Record<Page, [symbol: string, color: string]> = {
  general: ["gearshape.fill", "#77777D"],
  shortcuts: ["keyboard.fill", "#5E5CE6"],
  themes: ["paintpalette.fill", "#0A84FF"],
  permissions: ["hand.raised.fill", "#1F7AE0"],
  developer: ["hammer.fill", "#5A6472"],
};
/** 强调色上的字：黄色这类浅的用黑字。 */
const onAccent = () => (contrast("#FFFFFF", accent()) >= 3 ? "#FFFFFF" : "#000000");

export function openSettings(): void {
  void loadLoginItem();
  if (settingsWindow?.state()) return settingsWindow.focus();
  settingsWindow = Window.open(() => <Settings />, {
    id: "settings", title: t("settings.title"), defaultSize: { width: 760, height: 560 }, minSize: { width: 640, height: 420 },
    defaultPosition: "center", titleBar: { style: "hidden", height: BAR }, backdrop: "sidebar",
  });
  settingsWindow.focus();
}

export function Settings() {
  const page = signal<Page>("general");
  return (
    <Dark.Provider value={systemDark}>
    <View style={{ flex: 1, flexDirection: "row" }}>
      <View style={{ width: SIDEBAR }}>
        <TitleBar style={{ height: BAR }} />
        <View role="tablist" style={{ paddingHorizontal: 10, gap: 2 }}>
          <Each of={PAGES}>
            {(id) => {
              const on = () => page() === id();
              return (
                <View
                  role="tab"
                  accessibilityState={{ selected: on() }}
                  onPress={() => page.set(id())}
                  style={{
                    height: 32, paddingHorizontal: 8, gap: 8, borderRadius: 8, flexDirection: "row", alignItems: "center",
                    backgroundColor: on() ? accent() : "transparent",
                  }}
                >
                  <View style={{ width: 20, height: 20, borderRadius: 5, alignItems: "center", justifyContent: "center", backgroundColor: LOOKS[id()][1] }}>
                    <Symbol name={LOOKS[id()][0]} size={11} color="#FFFFFF" />
                  </View>
                  <Text style={{ fontSize: 13, color: on() ? onAccent() : windowColors().text }}>{t(`settings.${id()}`)}</Text>
                </View>
              );
            }}
          </Each>
        </View>
      </View>
      <View style={{ flex: 1, backgroundColor: systemDark() ? "#1E1E20" : "#FFFFFF" }}>
        <TitleBar style={{ height: BAR, paddingHorizontal: 20, alignItems: "center" }}>
          <Text role="header" style={{ fontSize: 15, fontWeight: 600, color: windowColors().text }}>{t(`settings.${page()}`)}</Text>
        </TitleBar>
        <Scroll style={{ flex: 1 }}>
          <View style={{ paddingHorizontal: 20, paddingBottom: 20, gap: 20 }}>
            <If when={page() === "general"}><General /></If>
            <If when={page() === "shortcuts"}><Shortcuts /></If>
            <If when={page() === "themes"}><Themes /></If>
            <If when={page() === "permissions"}><Permissions /></If>
            <If when={page() === "developer"}><Developer /></If>
          </View>
        </Scroll>
      </View>
    </View>
    </Dark.Provider>
  );
}

const UPDATE_BUTTON: Partial<Record<UpdateState, "update.restart" | "update.page">> = { ready: "update.restart", manual: "update.page" };
const updateNow = () => {
  if (updateState() === "ready") void restartToUpdate();
  else if (updateState() === "manual") void openUrl(updateUrl());
  else void lookForUpdate();
};
/** 还没查过就不写。 */
const updateNote = () => {
  const state = updateState();
  return state === "idle" ? undefined : t(`update.${state}`, { version: newVersion() });
};

async function addFolder(): Promise<void> {
  const folder = await FileDialog.openFolder({ title: t("files.add") });
  if (folder && !folders().includes(folder)) setFolders([...folders(), folder]);
}

function General() {
  const refused = signal(false);
  const languages = () => (["system", "zh", "en"] as Language[]).map((value) => ({ value, title: t(`language.${value}`) }));
  return (
    <>
      <Group colors={windowColors()}>
        <Line colors={windowColors()} title={t("settings.login")} note={refused() ? t("settings.loginRefused") : undefined}>
          <Toggle label={t("settings.login")} on={opensAtLogin()} onChange={async (on) => refused.set(!(await openAtLogin(on)))} />
        </Line>
        <Line colors={windowColors()} title={t("settings.language")}>
          <Choice colors={windowColors()} label={t("settings.language")} options={languages()} value={language()} onChange={chooseLanguage} />
        </Line>
        <Line colors={windowColors()} title={t("settings.english")} note={t("settings.englishNote")}>
          <Toggle label={t("settings.english")} on={englishKeyboard()} onChange={useEnglishKeyboard} />
        </Line>
      </Group>
      <Group colors={windowColors()}>
        <Line colors={windowColors()} title={t("files.folders")} note={t("files.foldersNote")}>
          <Button colors={windowColors()} title={t("files.add")} onPress={() => void addFolder()} />
        </Line>
        <Each of={folders()} key={(path) => path}>
          {(path) => (
            <Line colors={windowColors()} title={path().split("/").at(-1) ?? path()} note={path()}>
              <Button colors={windowColors()} title={t("files.remove")} label={`${t("files.remove")}，${path()}`} onPress={() => setFolders(folders().filter((one) => one !== path()))} />
            </Line>
          )}
        </Each>
      </Group>
      <Group colors={windowColors()}><SyncLine /></Group>
      <Group colors={windowColors()}>
        <Line colors={windowColors()} title={t("market.auto")} note={t("market.autoNote")}>
          <Toggle label={t("market.auto")} on={autoUpdate()} onChange={setAutoUpdate} />
        </Line>
      </Group>
      <Group colors={windowColors()}>
        <Missing />
        <Line colors={windowColors()} title={t("settings.version")} note={updateNote()}>
          <Text style={{ fontSize: 13, color: windowColors().sub }}>{appInfo().version ?? ""}</Text>
          <Button colors={windowColors()} title={t(UPDATE_BUTTON[updateState()] ?? "update.check")} onPress={updateNow} />
        </Line>
      </Group>
    </>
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
      .flatMap((tool) => seen(tool).map((command) => ({ tool: tool.id, command })))
      .sort((a, b) => Number(!hotkeyProblem(a.command.id)) - Number(!hotkeyProblem(b.command.id)));
  return (
    <>
    <Group colors={windowColors()}>
    <Line colors={windowColors()} title={t("shortcut.open")} note={note()}>
      <KeyField
        colors={windowColors()}
        label={t("shortcut.open")}
        value={shortcut()}
        onChange={async (keys) => refused.set((await changeShortcut(keys)) ? "" : keys)}
      />
    </Line>
    </Group>
    <If when={screenReaderEnabled() && lines().some((l) => l.command.hotkey?.startsWith("ctrl+alt+"))}>
      <Text style={{ fontSize: 13, color: windowColors().text }}>{t("shortcut.voiceOver")}</Text>
    </If>
    <If when={lines().length}>
      <Group colors={windowColors()}>
        <Each of={lines()} key={(l) => l.command.id}>
          {(line) => <HotkeyLine tool={line().tool} command={line().command} colors={windowColors()} />}
        </Each>
      </Group>
    </If>
    </>
  );
}

function Themes() {
  return (
    <>
      <View style={{ gap: 10 }}>
        <Heading colors={windowColors()}>{t("home.style")}</Heading>
        <View role="radiogroup" accessibilityLabel={t("home.style")} style={{ flexDirection: "row", gap: 16 }}>
          <Each of={STYLES}>{(style) => <StyleCard style={style()} />}</Each>
        </View>
        <Text style={{ fontSize: 12, color: windowColors().sub }}>{t("home.styleNote")}</Text>
      </View>
      <View style={{ gap: 10 }}>
        <Heading colors={windowColors()}>{t("theme.title")}</Heading>
        <View role="radiogroup" accessibilityLabel={t("theme.title")} style={{ flexDirection: "row", flexWrap: "wrap", gap: 16 }}>
          <Each of={THEME_IDS}>{(id) => <ThemeCard id={id()} />}</Each>
        </View>
      </View>
    </>
  );
}

/** 首页的一种风格，画个大概。 */
function StyleCard(props: { style: Style }) {
  const chosen = () => homeStyle() === props.style;
  const ink = (strength: number) => alpha(windowColors().text, strength);
  const dots = (count: number, size: number) => (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: size * 0.7 }}>
      <Each of={Array.from({ length: count }, (_, i) => i)}>{() => <View style={{ width: size, height: size, borderRadius: size * 0.26, backgroundColor: ink(0.4) }} />}</Each>
    </View>
  );
  return (
    <View role="radio" accessibilityLabel={t(`home.style.${props.style}`)} accessibilityState={{ checked: chosen() }} onPress={() => chooseStyle(props.style)} style={{ width: 160, gap: 6 }}>
      <View style={{ height: 96, padding: 10, gap: 8, borderRadius: 10, backgroundColor: windowColors().land, borderWidth: chosen() ? 3 : 1, borderColor: chosen() ? accent() : windowColors().selected }}>
        <View style={{ height: 8, width: 64, borderRadius: 3, backgroundColor: ink(0.25) }} />
        <If when={props.style === "panel"}>
          <View style={{ flex: 1, flexDirection: "row", gap: 6 }}>
            <View style={{ flex: 1, borderRadius: 6, backgroundColor: ink(0.15) }} />
            <View style={{ flex: 1, borderRadius: 6, backgroundColor: ink(0.15) }} />
          </View>
          {dots(5, 12)}
        </If>
        <If when={props.style === "icons"}>{dots(10, 16)}</If>
        <If when={props.style === "list"}>
          <Each of={[70, 54, 62, 46]}>
            {(width) => (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: ink(0.4) }} />
                <View style={{ width: width(), height: 5, borderRadius: 2, backgroundColor: ink(0.2) }} />
              </View>
            )}
          </Each>
        </If>
      </View>
      <Text style={{ fontSize: 13, color: windowColors().text }}>{chosen() ? t("theme.current", { name: t(`home.style.${props.style}`) }) : t(`home.style.${props.style}`)}</Text>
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
      style={{ width: 160, gap: 6 }}
    >
      <View
        style={{
          height: 96, padding: 10, gap: 8, borderRadius: 10, backgroundColor: c().panel,
          borderWidth: chosen() ? 3 : 1, borderColor: chosen() ? accent() : windowColors().selected,
        }}
      >
        <View style={{ height: 14, width: 84, borderRadius: 4, backgroundColor: c().selected }} />
        <View style={{ flex: 1, flexDirection: "row", gap: 6 }}>
          <View style={{ flex: 1, borderRadius: 6, backgroundColor: c().land }} />
          <View style={{ flex: 1, borderRadius: 6, backgroundColor: c().land }} />
        </View>
        <View style={{ flexDirection: "row", gap: 6 }}>
          <Each of={[0.5, 0.35, 0.35, 0.35]} key="index">{(strength) => <View style={{ width: 12, height: 12, borderRadius: 4, backgroundColor: alpha(c().text, strength()) }} />}</Each>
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
          <View style={{ gap: 6 }}>
            <Heading colors={windowColors()}>{group().title}</Heading>
            <Group colors={windowColors()}>
              <Each of={group().lines} key={(l) => `${l.tool.id} ${l.permission.name}`}>
                {(line) => <PermissionLine tool={line().tool} permission={line().permission} colors={windowColors()} showTool={!byTool()} />}
              </Each>
            </Group>
          </View>
        )}
      </Each>
      <If when={all().length === 0}>
        <Text style={{ fontSize: 13, color: windowColors().text }}>{t("permission.none")}</Text>
      </If>
    </View>
  );
}

function Developer() {
  const choose = async () => {
    const folder = await FileDialog.openFolder({ title: t("developer.choose") });
    if (folder) await openInstall([folder]);
  };
  const link = signal("");
  const failed = signal("");
  const loading = signal(false);
  const attempt = async (work: () => Promise<string>) => {
    failed.set("");
    loading.set(true);
    try {
      await openInstall([await work()]);
    } catch (error) {
      failed.set(reasonOf(error));
    } finally {
      loading.set(false);
    }
  };
  const chooseFile = async () => {
    const [file] = (await FileDialog.openFile({ title: t("developer.chooseFile"), filters: [{ name: "Atlas", extensions: ["atlasplugin"] }] })) ?? [];
    if (file) await attempt(() => Tools.readPackage(file));
  };
  const fetchLink = async () => {
    if (loading()) return;
    const repo = repoOf(link());
    if (!repo) return failed.set(t("github.link"));
    await attempt(() => fetchFromGithub(repo));
  };
  return (
    <Group colors={windowColors()}>
      <Line colors={windowColors()} title={t("developer.mode")} note={t("developer.risk")}>
        <Toggle label={t("developer.mode")} on={developer()} onChange={setDeveloper} />
      </Line>
      <If when={developer()}>
        <Line colors={windowColors()} title={t("developer.folder")} note={t("developer.folderNote")}>
          <Button colors={windowColors()} title={t("developer.choose")} onPress={() => void choose()} />
        </Line>
        <Line colors={windowColors()} title={t("developer.file")} note={t("developer.fileNote")}>
          <Button colors={windowColors()} title={t("developer.chooseFile")} onPress={() => void chooseFile()} />
        </Line>
        <Line colors={windowColors()} title={t("developer.github")} note={failed() || t("developer.githubNote")}>
          <Input
            autoCorrect={false}
            accessibilityLabel={t("developer.github")}
            placeholder="github.com/…/…"
            value={link()}
            onChange={({ value }) => link.set(value)}
            onSubmit={() => void fetchLink()}
            style={{ ...fieldStyle(windowColors()), width: 200, placeholderColor: windowColors().sub }}
          />
          <Button colors={windowColors()} title={t(loading() ? "market.loading" : "developer.fetch")} onPress={() => void fetchLink()} />
        </Line>
        <Each of={tools().filter((tool) => tool.source === "folder")} key={(tool) => tool.id}>
          {(tool) => (
            <Line colors={windowColors()} title={tool().name} note={tool().folder}>
              <Button colors={windowColors()} title={t("card.reload")} onPress={() => reload(tool().id)} />
            </Line>
          )}
        </Each>
      </If>
    </Group>
  );
}
