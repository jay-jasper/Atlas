// 主界面里的设置页：通用、外观、同步、权限、高级、关于。启动器和小组件在 `Launcher.tsx`，快捷键在 `Shortcuts.tsx`。
import { Shell, Tools } from "atlas-native";
import { Input } from "nsh/base";
import { appInfo, cleanup, colorScheme, Image, type JSX, keymap, openUrl, platform, resource, signal, Text, View } from "nsh";
import { FileDialog } from "nsh/desktop";
import { barTools, inBar, showInBar } from "../bar";
import icon from "../../assets/icon.svg";
import { t } from "../text";
import { changeShortcut, chinese, chooseLanguage, inMenuBar, type Language, language, openAtLogin, opensAtLogin, shortcut, shortcutTaken, showInMenuBar } from "../settings";
import { developer, reload, setDeveloper } from "../developer";
import { changed, pref, resetPrefs, setPref } from "../prefs";
import { brokenReason, restart } from "../runner";
import { chooseTheme, currentTheme, mineId, pageColors, skinOfId, Skinned } from "../state";
import { alpha, type Font, FONTS, type Scheme, THEME_IDS, type ThemeId } from "../theme";
import { cities } from "../../../tools/shared/times";
import { refreshTools, type Tool, tools } from "../tools";
import { NEEDS, openGuide } from "./AccessibilityGuide";
import { autoUpdate, fetchFromGithub, reasonOf, repoOf, setAutoUpdate } from "../market";
import { lookForUpdate, newVersion, restartToUpdate, type UpdateState, updateState, updateUrl } from "../update";
import { openInstall } from "./Install";
import { accent, Button, Choice, Empty, fieldStyle, Group, Heading, KeyField, Line, Toggle } from "./parts";
import { PermissionLine, permissionName } from "./Permissions";
import { MyThemes } from "./MyThemes";
import { More, PrefChoice, PrefRange, PrefToggle, Reset } from "./Pref";
import { Badge } from "./RowIcon";
import { PickSetting } from "./PickBar";
import { SyncLine } from "./SyncLine";
import { notify } from "./Toast";
import { Texture } from "./Texture";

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

/** 一组设置，上面写这组是什么。 */
export const Section = (props: { title?: string; children?: JSX.Element }) => (
  <View style={{ gap: 8 }}>
    <If when={props.title}><Heading colors={pageColors()}>{props.title!}</Heading></If>
    <Group colors={pageColors()}>{props.children}</Group>
  </View>
);

/** 打开 Atlas 的键。通用和快捷键两页都有。 */
export function OpenKey() {
  const refused = signal("");
  const note = () => {
    if (refused()) return t("shortcut.refused", { keys: keymap.label(refused()) });
    return shortcutTaken() ? t("shortcut.taken") : undefined;
  };
  return (
    <Line colors={pageColors()} find="shortcut.open" title={t("shortcut.open")} note={note()}>
      <KeyField colors={pageColors()} label={t("shortcut.open")} value={shortcut()} onChange={async (keys) => refused.set((await changeShortcut(keys)) ? "" : keys)} />
    </Line>
  );
}

export function General() {
  const refused = signal(false);
  const languages = () => (["system", "zh", "en"] as Language[]).map((value) => ({ value, title: t(`language.${value}`) }));
  return (
    <>
      <Section title={t("general.start")}>
        <Line colors={pageColors()} find="settings.login" title={t("settings.login")} note={refused() ? t("settings.loginRefused") : undefined}>
          <Toggle label={t("settings.login")} on={opensAtLogin()} onChange={async (on) => refused.set(!(await openAtLogin(on)))} />
        </Line>
        <Line colors={pageColors()} find="settings.language" title={t("settings.language")} note={t("settings.languageNote")}>
          <Choice colors={pageColors()} label={t("settings.language")} options={languages()} value={language()} onChange={chooseLanguage} />
        </Line>
        <Line colors={pageColors()} find="settings.menuBar" title={t("settings.menuBar")} note={t("settings.menuBarNote")}>
          <Toggle label={t("settings.menuBar")} on={inMenuBar()} onChange={showInMenuBar} />
        </Line>
        <OpenKey />
        <PrefChoice name="screen" options={[["mouse", t("screen.mouse")], ["window", t("screen.window")], ["primary", t("screen.primary")]]} />
        <Line colors={pageColors()} find="pref.spot" title={t("pref.spot")} note={t(changed("spot") ? "spot.moved" : "spot.note")}><Reset name="spot" /></Line>
      </Section>
      <If when={barTools().length && platform.os === "macos"}>
        <Section title={t("bar.tools")}>
          <Text style={{ paddingHorizontal: 14, paddingVertical: 10, fontSize: 12, lineHeight: 17, color: pageColors().sub }}>{t("bar.toolsNote")}</Text>
          <Each of={barTools().filter((tool) => tool.enabled)} key={(tool) => tool.id}>
            {(tool) => <Line colors={pageColors()} icon={<Badge size={24} color={tool()} />} title={tool().name}><Toggle label={tool().name} on={inBar(tool().id)} onChange={(on) => showInBar(tool().id, on)} /></Line>}
          </Each>
        </Section>
      </If>
      <Section title={t("general.picks")}><PickSetting /></Section>
      <More has={["pref.toastAt", "pref.toastStay", "pref.sounds", "pref.degrees", "pref.currency", "pref.city", "market.auto"]}>
      <Section title={t("general.toast")}>
        <PrefChoice name="toastAt" options={[["bottom", t("toastAt.bottom")], ["top", t("toastAt.top")]]} after={() => notify(t("toast.sample"))} />
        <PrefChoice name="toastStay" note={t("toastStay.note")} options={([1, 2, 4, 8] as const).map((n): [1 | 2 | 4 | 8, string] => [n, t("home.seconds", { count: n })])} />
        <If when={platform.os === "macos"}><PrefToggle name="sounds" note={t("sounds.note")} /></If>
      </Section>
      <Section title={t("general.units")}>
        <PrefChoice name="degrees" options={[["auto", t("units.auto")], ["c", "°C"], ["f", "°F"]]} />
        <PrefChoice name="currency" note={t("currency.note")} options={[["", t("units.auto")], ...MONEY.map((code): [string, string] => [code, `${moneyName(code)}  ${code}`])]} />
        <PrefChoice name="city" note={t("city.note")} options={[["", t("units.auto")], ...cities().map((one): [string, string] => [one.id, chinese() ? one.zh : one.en]).filter(([id], i, all) => all.findIndex(([other]) => other === id) === i)]} />
      </Section>
      <Section title={t("general.updates")}>
        <Line colors={pageColors()} find="market.auto" title={t("market.auto")} note={t("market.autoNote")}>
          <Toggle label={t("market.auto")} on={autoUpdate()} onChange={setAutoUpdate} />
        </Line>
      </Section>
      </More>
    </>
  );
}

/** 常用货币，和它们在界面语言里叫什么。 */
const MONEY = ["CNY", "USD", "EUR", "JPY", "GBP", "HKD", "KRW", "SGD", "AUD", "CAD", "CHF", "NZD", "THB", "MYR", "INR"];
const moneyName = (code: string) => t(`money.${code}` as "money.CNY");

/** 一组设置上面的工具名。 */
export function ToolHead(props: { tool: Tool }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Badge size={22} color={props.tool} />
      <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: pageColors().text }}>{props.tool.name}</Text>
    </View>
  );
}

export function Themes() {
  return (
    <>
      <View style={{ gap: 10 }}>
        <Heading colors={pageColors()}>{t("theme.title")}</Heading>
        <View role="radiogroup" accessibilityLabel={t("theme.title")} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(156px, 1fr))", gap: 16 }}>
          <Each of={THEME_IDS}>{(id) => <ThemeCard id={id()} />}</Each>
        </View>
      </View>
      <MyThemes />
      <Section>
        <PrefChoice name="darkTheme" note={t("darkTheme.note")} options={[["", t("darkTheme.same")], ...THEME_IDS.map((id): [string, string] => [id, t(`theme.${id}`)]), ...pref("mine").map((one): [string, string] => [mineId(one), one.name])]} />
        <Accents />
        <PrefChoice name="size" note={t("size.note")} options={[[0.9, t("size.small")], [1, t("size.usual")], [1.1, t("size.large")], [1.25, t("size.huge")]]} />
      </Section>
      <More has={["pref.cover", "pref.radius", "pref.font", "pref.texture", "pref.motion"]}>
        <Section>
          <PrefRange name="cover" note={t("cover.note")} min={30} max={100} step={2} unit="%" rest={Math.round(100 * coverNow())} />
          <PrefRange name="radius" min={0} max={28} step={2} />
          <PrefChoice name="font" options={[["", t("font.theme")], ...(Object.keys(FONTS) as Font[]).map((one): [Font, string] => [one, t(`font.${one}`)])]} />
          <PrefToggle name="texture" note={t("texture.note")} />
          <PrefToggle name="motion" note={t("motion.note")} />
        </Section>
      </More>
    </>
  );
}

/** 现在的主题自己盖多少颜色。 */
const coverNow = () => Number(/([\d.]+)\)$/.exec(skinOfId(currentTheme(), colorScheme() as Scheme).fill)?.[1] ?? 1);

const ACCENTS = ["#0A66D0", "#6E56CF", "#C93672", "#C8371B", "#B25E09", "#2B7A3D", "#0B7285", "#5B6470"];
/** 强调色：主题自己的，或者挑一个。 */
function Accents() {
  const dot = (color: string, name: string) => (
    <View
      role="radio"
      accessibilityLabel={name}
      accessibilityState={{ checked: pref("accent") === color }}
      onPress={() => setPref("accent", color)}
      style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: color, boxShadow: pref("accent") === color ? `0 0 0 2px ${pageColors().panel}, 0 0 0 4px ${color}` : "none" }}
    />
  );
  return (
    <Line colors={pageColors()} find="pref.accent" title={t("pref.accent")} note={t("accent.note")}>
      <If when={changed("accent")}><Button colors={pageColors()} title={t("accent.theme")} onPress={() => resetPrefs("accent")} /></If>
      <View role="radiogroup" accessibilityLabel={t("pref.accent")} style={{ flexDirection: "row", gap: 9 }}>
        <Each of={ACCENTS}>{(color) => dot(color(), color())}</Each>
      </View>
    </Line>
  );
}

export function ThemeCard(props: { id: string; /** 用户自己配的，名字也是自己起的。 */ name?: string }) {
  const of = () => skinOfId(props.id, colorScheme() as Scheme);
  const c = () => of().colors;
  const name = () => props.name ?? t(`theme.${props.id as ThemeId}`);
  const chosen = () => currentTheme() === props.id;
  return (
    <View
      role="radio"
      accessibilityLabel={name()}
      accessibilityState={{ checked: chosen() }}
      onPress={() => chooseTheme(props.id)}
      style={{ gap: 6 }}
    >
      <View
        style={{
          height: 96, padding: 10, gap: 8, borderRadius: 12, overflow: "hidden", backgroundColor: c().panel,
          borderWidth: chosen() ? 3 : 1, borderColor: chosen() ? accent() : pageColors().selected,
        }}
      >
        <Skinned.Provider value={of}><Texture scale={0.25} /></Skinned.Provider>
        <View style={{ height: 14, width: 84, borderRadius: 4, backgroundColor: c().selected }} />
        <View style={{ flex: 1, flexDirection: "row", gap: 6 }}>
          <View style={{ flex: 1, borderRadius: 6, backgroundColor: c().land }} />
          <View style={{ flex: 1, borderRadius: 6, backgroundColor: c().land }} />
        </View>
        <View style={{ flexDirection: "row", gap: 6 }}>
          <Each of={[0.5, 0.35, 0.35, 0.35]} key="index">{(strength) => <View style={{ width: 12, height: 12, borderRadius: 4, backgroundColor: alpha(c().text, strength()) }} />}</Each>
        </View>
      </View>
      <Text style={{ fontSize: 13, color: pageColors().text }}>
        {chosen() ? t("theme.current", { name: name() }) : name()}
      </Text>
    </View>
  );
}

/** 同步文件夹，和哪些工具跟着同步。 */
export function Sync() {
  const able = () => tools().filter((tool) => tool.sync && tool.enabled && !tool.problem);
  return (
    <>
      <Group colors={pageColors()}><SyncLine /></Group>
      <If when={able().length}>
        <Section title={t("sync.tools")}>
          <Each of={able()} key={(tool) => tool.id}>
            {(tool) => (
              <Line colors={pageColors()} title={tool().name} note={tool().sync!.what}>
                <Toggle
                  label={t("sync.tool", { name: tool().name })}
                  on={tool().sync!.on}
                  onChange={(on) => {
                    Tools.setSync(tool().id, on);
                    refreshTools();
                  }}
                />
              </Line>
            )}
          </Each>
        </Section>
      </If>
    </>
  );
}

export function Permissions() {
  const by = signal<"tool" | "permission">("tool");
  const show = signal<"allowed" | "all">("allowed");
  const all = () => tools().flatMap((tool) => (tool.permissions ?? []).map((permission) => ({ tool, permission })));
  const shown = () => all().filter((l) => show() === "all" || l.permission.decision === "allowed");
  const access = signal(Shell.accessibility());
  const timer = setInterval(() => access.set(Shell.accessibility()), 2000); // 用户在系统设置里改了，回来就要是新的
  cleanup(() => clearInterval(timer));
  /** 系统还让 Atlas 控制其他应用，但已经没有工具在用。 */
  const unused = () => !all().some((l) => NEEDS.includes(l.permission.name) && l.permission.decision === "allowed") && access() !== "none";
  const groups = () => {
    const found = new Map<string, ReturnType<typeof all>>();
    for (const one of shown()) {
      const key = by() === "tool" ? one.tool.id : permissionName(one.permission.name);
      found.set(key, [...(found.get(key) ?? []), one]);
    }
    return [...found].map(([title, lines]) => ({ title, lines }));
  };
  return (
    <>
      <Group colors={pageColors()}>
        <Line colors={pageColors()} title={t("permission.system")} note={unused() ? t("permission.unused", { permission: permissionName("windows.control") }) : t("permission.systemNote")}>
          <Text style={{ fontSize: 13, color: pageColors().sub }}>{t(access() === "none" ? "permission.is.unasked" : "permission.is.allowed")}</Text>
          <If when={access() === "none"}><Button colors={pageColors()} title={t("tool.allow")} onPress={openGuide} /></If>
        </Line>
      </Group>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Text role="header" style={{ flex: 1, fontSize: 15, fontWeight: 600, color: pageColors().text }}>{t("permission.tools")}</Text>
        <Choice colors={pageColors()} label={t("tools.show")} value={show()} options={[{ value: "allowed", title: t("permission.onlyAllowed") }, { value: "all", title: t("permission.every") }]} onChange={(next) => show.set(next)} />
        <Choice colors={pageColors()} label={t("permission.byTool")} value={by()} options={[{ value: "tool", title: t("permission.byTool") }, { value: "permission", title: t("permission.byPermission") }]} onChange={(next) => by.set(next)} />
      </View>
      <Each of={groups()} key={(g) => g.title}>
        {(group) => (
          <View style={{ gap: 8 }}>
            <If when={by() === "tool"} else={<Heading colors={pageColors()}>{group().title}</Heading>}><ToolHead tool={group().lines[0]!.tool} /></If>
            <Group colors={pageColors()}>
              <Each of={group().lines} key={(l) => `${l.tool.id} ${l.permission.name}`}>
                {(line) => <PermissionLine tool={line().tool} permission={line().permission} colors={pageColors()} showTool={by() === "permission"} />}
              </Each>
            </Group>
          </View>
        )}
      </Each>
      <If when={!shown().length}>
        <Empty colors={pageColors()} symbol="hand.raised" title={t(all().length ? "permission.noneAllowed" : "permission.none")} note={t("permission.noneNote")} />
      </If>
    </>
  );
}

/** 版本、更新、源码。 */
export function About(props: { welcome: () => void }) {
  const links = [["about.source", "https://github.com/jay-jasper/Atlas"], ["about.plugins", "https://github.com/jay-jasper/atlas-plugins"], ["about.issues", "https://github.com/jay-jasper/Atlas/issues"]] as const;
  return (
    <>
      <View style={{ paddingVertical: 20, gap: 6, alignItems: "center" }}>
        <Image src={icon} style={{ width: 96, height: 96, marginBottom: 6 }} />
        <Text style={{ fontSize: 24, fontWeight: 700, color: pageColors().text }}>Atlas</Text>
        <Text style={{ fontSize: 13, color: pageColors().sub }}>{t("card.version", { version: appInfo().version ?? "" })}</Text>
      </View>
      <Group colors={pageColors()}>
        <Line colors={pageColors()} title={t("settings.version")} note={updateNote()}>
          <Button colors={pageColors()} title={t(UPDATE_BUTTON[updateState()] ?? "update.check")} onPress={updateNow} />
        </Line>
      </Group>
      <Group colors={pageColors()}>
        <Line colors={pageColors()} title={t("welcome.title")} note={t("welcome.again")}>
          <Button colors={pageColors()} title={t("action.open")} label={`${t("action.open")}，${t("welcome.title")}`} onPress={props.welcome} />
        </Line>
        <Each of={links} key={([key]) => key}>
          {(link) => (
            <Line colors={pageColors()} title={t(link()[0])} note={link()[1].slice(8)}>
              <Button colors={pageColors()} title={t("action.open")} label={`${t("action.open")}，${t(link()[0])}`} onPress={() => void openUrl(link()[1])} />
            </Line>
          )}
        </Each>
      </Group>
    </>
  );
}

/** 高级：开发者模式和装本地的工具。 */
export function Advanced() {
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
    const file = await FileDialog.openFile({ title: t("developer.chooseFile"), filters: [{ name: "Atlas", extensions: ["atlasplugin"] }] });
    if (file) await attempt(() => Tools.readPackage(file));
  };
  const fetchLink = async () => {
    if (loading()) return;
    const repo = repoOf(link());
    if (!repo) return failed.set(t("github.link"));
    await attempt(() => fetchFromGithub(repo));
  };
  return (
    <>
    <Usage />
    <Group colors={pageColors()}>
      <Line colors={pageColors()} find="developer.mode" title={t("developer.mode")} note={t("developer.risk")}>
        <Toggle label={t("developer.mode")} on={developer()} onChange={setDeveloper} />
      </Line>
      <If when={developer()}>
        <Line colors={pageColors()} title={t("developer.folder")} note={t("developer.folderNote")}>
          <Button colors={pageColors()} title={t("developer.choose")} onPress={() => void choose()} />
        </Line>
        <Line colors={pageColors()} title={t("developer.file")} note={t("developer.fileNote")}>
          <Button colors={pageColors()} title={t("developer.chooseFile")} onPress={() => void chooseFile()} />
        </Line>
        <Line colors={pageColors()} title={t("developer.github")} note={failed() || t("developer.githubNote")}>
          <Input
            autoCorrect={false}
            accessibilityLabel={t("developer.github")}
            placeholder="github.com/…/…"
            value={link()}
            onChange={({ value }) => link.set(value)}
            onSubmit={() => void fetchLink()}
            style={{ ...fieldStyle(pageColors()), width: 200, placeholderColor: pageColors().sub }}
          />
          <Button colors={pageColors()} title={t(loading() ? "market.loading" : "developer.fetch")} onPress={() => void fetchLink()} />
        </Line>
        <Each of={tools().filter((tool) => tool.source === "folder")} key={(tool) => tool.id}>
          {(tool) => (
            <Line colors={pageColors()} title={tool().name} note={tool().folder}>
              <Button colors={pageColors()} title={t("card.reload")} onPress={() => reload(tool().id)} />
            </Line>
          )}
        </Each>
      </If>
    </Group>
    </>
  );
}

const megabytes = (bytes: number) => (bytes < 950_000 ? `${Math.ceil(bytes / 1000)} KB` : `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB`);
type Footprint = Record<string, { data: number; memory: number; on: boolean }>;

/** 每个工具占多少，坏了的重新启动，缓存和日志。 */
function Usage() {
  const c = pageColors;
  const round = signal(0);
  const timer = setInterval(() => round.update((n) => n + 1), 5000);
  cleanup(() => clearInterval(timer));
  const all = resource(round, () => Tools.footprint() as Promise<Footprint>);
  const cache = resource(round, () => Shell.cache(false));
  const every = signal(false);
  const weight = (id: string) => (all()?.[id]?.memory ?? 0) + (all()?.[id]?.data ?? 0) + (toolSize(id) ?? 0);
  const toolSize = (id: string) => tools().find((tool) => tool.id === id)?.size;
  const sorted = () => [...tools()].sort((a, b) => Number(Boolean(brokenReason(b.id))) - Number(Boolean(brokenReason(a.id))) || weight(b.id) - weight(a.id));
  const shown = () => (every() ? sorted() : sorted().slice(0, 6));
  const note = (tool: Tool) => {
    const one = all()?.[tool.id];
    const parts = [
      brokenReason(tool.id) ? t("usage.broken") : one?.on ? t("usage.on") : "", one?.memory ? t("usage.memory", { size: megabytes(one.memory) }) : "",
      tool.size ? t("usage.app", { size: megabytes(tool.size) }) : "", one?.data ? t("usage.data", { size: megabytes(one.data) }) : "",
    ];
    return parts.filter(Boolean).join(t("guide.and"));
  };
  const log = () => Shell.logFile();
  return (
    <>
      <Section title={t("advanced.usage")}>
        <Each of={shown()} key={(tool) => tool.id}>
          {(tool) => (
            <Line colors={c()} icon={<Badge size={24} color={tool()} />} title={tool().name} note={note(tool())}>
              <If when={brokenReason(tool().id)}><Button colors={c()} title={t("usage.restart")} label={`${t("usage.restart")}，${tool().name}`} onPress={() => restart(tool().id)} /></If>
            </Line>
          )}
        </Each>
        <If when={tools().length > 6}><Line colors={c()} title={t("home.count", { count: tools().length })}><Button colors={c()} title={t(every() ? "usage.less" : "usage.every")} onPress={() => every.set(!every())} /></Line></If>
      </Section>
      <Section>
        <Line colors={c()} find="advanced.cache" title={t("advanced.cache")} note={t("cache.note")}>
          <Text style={{ fontSize: 13, color: c().sub }}>{megabytes(cache() ?? 0)}</Text>
          <Button colors={c()} title={t("pref.forget")} label={`${t("pref.forget")}，${t("advanced.cache")}`} onPress={() => void Shell.cache(true).then(() => round.update((n) => n + 1))} />
        </Line>
        <Line colors={c()} find="advanced.log" title={t("advanced.log")} note={t("log.note")}>
          <If when={log()}>{(path) => <Button colors={c()} title={t("action.reveal")} label={`${t("action.reveal")}，${t("advanced.log")}`} onPress={() => void Shell.reveal(path())} />}</If>
        </Line>
      </Section>
    </>
  );
}
