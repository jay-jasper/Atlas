// 首次启动：试快捷键，推荐三个工具，看权限。不提前要任何系统权限。
import { Shell, Tools } from "atlas-native";
import { keymap, resource, Scroll, signal, Text, View } from "nsh";
import { ShortcutInput } from "nsh/base";
import { t } from "nsh/i18n";
import { start } from "../runner";
import { changeShortcut, chinese, shortcut, shortcutTaken } from "../settings";
import { colors } from "../state";
import { fromNative, refreshTools, toolOf } from "../tools";
import { goTo, nextStep, welcomeStep } from "../welcome";
import { NEEDS, openGuide } from "./AccessibilityGuide";
import { Button, Heading, Line, Toggle } from "./parts";
import { permissionName } from "./Permissions";

const WIDTH = 800;

export function Welcome(props: { close: () => void }) {
  /** 刚装上的工具。 */
  const installed = signal<string[]>([]);
  keymap.bind("escape", props.close, { when: "always", scope: "window" });
  return (
    <View style={{ width: WIDTH, borderRadius: 16, overflow: "hidden", padding: 28, gap: 20, backgroundColor: colors().panel }}>
      <If when={welcomeStep() === "shortcut"}><TryShortcut /></If>
      <If when={welcomeStep() === "tools"}><Recommend install={(ids) => installed.set(ids)} /></If>
      <If when={welcomeStep() === "permissions"}><Decide tools={installed()} /></If>
    </View>
  );
}

function Title(props: { children: string }) {
  return <Text role="header" style={{ fontSize: 24, fontWeight: 600, color: colors().text }}>{props.children}</Text>;
}

function TryShortcut() {
  const refused = signal("");
  const note = () => {
    if (refused()) return t("shortcut.refused", { keys: keymap.label(refused()) });
    return shortcutTaken() ? t("shortcut.taken") : t("welcome.other");
  };
  return (
    <>
      <Title>{shortcutTaken() ? t("welcome.taken", { keys: keymap.label(shortcut()) }) : t("welcome.press", { keys: keymap.label(shortcut()) })}</Title>
      <Text style={{ fontSize: 15, color: colors().text }}>{t("welcome.pressWhy")}</Text>
      <Line colors={colors()} title={t("shortcut.open")} note={note()}>
        <ShortcutInput
          accessibilityLabel={t("shortcut.open")}
          placeholder={t("shortcut.record")}
          value={shortcut()}
          class="text-sm focus:border-2 focus:border-blue-600"
          onChange={async ({ value }) => refused.set((await changeShortcut(value)) ? "" : value)}
          style={{ height: 32, minWidth: 120, paddingHorizontal: 12, borderRadius: 8, justifyContent: "center", backgroundColor: colors().shore }}
        />
      </Line>
      <View style={{ flexDirection: "row" }}><Button colors={colors()} title={t("welcome.skip")} onPress={nextStep} /></View>
    </>
  );
}

function Recommend(props: { install: (ids: string[]) => void }) {
  const off = signal<string[]>([]);
  const failed = signal("");
  const found = resource(chinese, async (zh) =>
    (await Promise.all(Tools.official().map(async (folder) => fromNative(await Tools.inspect(folder, zh))))).filter((tool) => !tool.problem));
  const all = () => found() ?? [];
  const wanted = () => all().filter((tool) => !off().includes(tool.id));
  const install = async () => {
    try {
      props.install(await Promise.all(wanted().map((tool) => Tools.install(tool.folder!))));
      refreshTools();
      nextStep();
    } catch (error) {
      refreshTools();
      failed.set((error as Error).message);
    }
  };
  return (
    <>
      <Title>{t("welcome.tools")}</Title>
      <View style={{ gap: 8 }}>
        <Each of={all()} key={(tool) => tool.id}>
          {(tool) => (
            <Line colors={colors()} title={tool().name} note={tool().summary}>
              <Toggle
                label={tool().name}
                on={!off().includes(tool().id)}
                onChange={(on) => off.update((ids) => (on ? ids.filter((id) => id !== tool().id) : [...ids, tool().id]))}
              />
            </Line>
          )}
        </Each>
      </View>
      <If when={failed()}><Text accessibilityLiveRegion="polite" style={{ fontSize: 13, color: colors().text }}>{t("install.failed", { reason: failed() })}</Text></If>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button colors={colors()} title={t("welcome.none")} onPress={() => goTo("tips")} />
        <If when={wanted().length}><Button colors={colors()} title={t("welcome.install", { count: wanted().length })} onPress={() => void install()} /></If>
      </View>
    </>
  );
}

function Decide(props: { tools: string[] }) {
  const tools = () => props.tools.map((id) => toolOf(id)).filter((tool) => tool !== undefined);
  // 都选完了才开始运行，这样不会再弹窗问一遍
  const done = () => {
    for (const tool of tools()) if (tool.background) start(tool.id);
    const controls = tools().some((tool) => tool.permissions?.some((p) => NEEDS.includes(p.name) && p.decision === "allowed"));
    nextStep();
    if (controls && Shell.accessibility() !== "all") openGuide();
  };
  return (
    <>
      <Title>{t("welcome.permissions")}</Title>
      <Text style={{ fontSize: 13, color: colors().sub }}>{t("welcome.permissionsNote")}</Text>
      {/* 露出半行，看得出下面还有 */}
      <Scroll style={{ maxHeight: 365 }}>
        <View style={{ gap: 16 }}>
          <Each of={tools()} key={(tool) => tool.id}>
            {(tool) => (
              <View style={{ gap: 4 }}>
                <Heading colors={colors()}>{tool().name}</Heading>
                <Each of={tool().permissions ?? []} key={(p) => p.name}>
                  {(permission) => (
                    <Line colors={colors()} title={permissionName(permission().name)} note={permission().why}>
                      <If when={permission().sensitive} else={<Text style={{ fontSize: 13, color: colors().sub }}>{t("install.agrees")}</Text>}>
                        <Choice tool={tool().id} name={permission().name} decision={permission().decision} />
                      </If>
                    </Line>
                  )}
                </Each>
              </View>
            )}
          </Each>
        </View>
      </Scroll>
      <View style={{ flexDirection: "row" }}><Button colors={colors()} title={t("welcome.continue")} onPress={done} /></View>
    </>
  );
}

/** 两个都不预选。 */
function Choice(props: { tool: string; name: string; decision: "allowed" | "denied" | null }) {
  const options = [["denied", "ask.deny"], ["allowed", "ask.allow"]] as const;
  return (
    <View role="radiogroup" accessibilityLabel={permissionName(props.name)} style={{ flexDirection: "row", gap: 4 }}>
      <Each of={options} key={([id]) => id}>
        {(option) => {
          const [id, title] = option();
          return (
            <View
              role="radio"
              accessibilityLabel={t(title)}
              accessibilityState={{ checked: props.decision === id }}
              onPress={() => {
                // 不用 `decide`：那会马上让工具运行，它就接着问还没选的
                Tools.grant(props.tool, props.name, id === "allowed");
                refreshTools();
              }}
              style={{
                height: 30, paddingHorizontal: 14, borderRadius: 8, borderWidth: 1, borderColor: colors().selected, justifyContent: "center",
                backgroundColor: props.decision === id ? colors().selected : "transparent",
              }}
            >
              <Text style={{ fontSize: 13, color: colors().text }}>{t(title)}</Text>
            </View>
          );
        }}
      </Each>
    </View>
  );
}
