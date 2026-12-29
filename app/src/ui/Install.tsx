// 安装页。所有来源都先到这里：先看清楚它是什么、要什么，再装；后台工具装好接着问权限。
import { Tools } from "atlas-native";
import { keymap, Scroll, screenReaderEnabled, signal, Text, untracked, View } from "nsh";
import { Window, type WindowRef } from "nsh/desktop";
import { t } from "../text";
import { agreeKeys, firstKeys, globalKeys, takenBy } from "../hotkeys";
import { invite, start } from "../runner";
import { languages } from "../settings";
import { pageColors } from "../state";
import { alpha } from "../theme";
import { reasonOf, refreshMarket } from "../market";
import { fromNative, refreshTools, seen, type Tool, toolOf } from "../tools";
import { Act, BARE } from "./Dialog";
import { Group, Heading, KeyField, Line, Symbol } from "./parts";
import { Badge } from "./RowIcon";
import { AskCard, permissionName } from "./Permissions";

let installWindow: WindowRef | undefined;

export async function openInstall(folders: string[]): Promise<void> {
  const found = await Promise.all(folders.map(async (folder) => fromNative(await Tools.inspect(folder, languages()))));
  installWindow?.close();
  installWindow = Window.open(() => <Install tools={found} done={() => installWindow?.close()} />, {
    id: "install", title: t("install.title"), ...BARE, defaultSize: { width: 560, height: 560 }, minSize: { width: 460, height: 360 },
    defaultPosition: "center",
  });
  installWindow.focus();
}

/** 既看得到隐私内容，又能联网。 */
const canLeak = (tool: Tool) =>
  !!tool.permissions?.some((p) => p.name.startsWith("network:")) && !!tool.permissions.some((p) => p.sensitive);

export function Install(props: { tools: Tool[]; done: () => void }) {
  const installed = signal<string[]>([]);
  const failed = signal("");
  const good = () => props.tools.filter((tool) => !tool.problem);
  const keys = signal(firstKeys(untracked(good)));
  const questions = () =>
    installed().flatMap((id) => {
      const tool = toolOf(id);
      const open = tool?.background ? (tool.permissions ?? []).filter((p) => p.sensitive && !p.decision) : [];
      return open.map((p) => ({ tool: id, permission: p.name }));
    });
  const install = () => {
    try {
      const ids = good().map((tool) => Tools.install(tool.folder!));
      agreeKeys(keys());
      refreshTools();
      for (const id of ids) {
        if (!toolOf(id)?.background) continue;
        invite(id, 10);
        start(id);
      }
      refreshMarket();
      installed.set(ids);
      if (!questions().length) props.done();
    } catch (error) {
      failed.set(reasonOf(error));
    }
  };
  return (
    <View desktop={{ windowDrag: true }} style={{ flex: 1, paddingTop: 10, backgroundColor: pageColors().panel }}>
      <If
        when={installed().length === 0}
        else={
          <Scroll style={{ flex: 1 }}>
            <Each of={questions()} key={(q) => `${q.tool} ${q.permission}`}>{(ask) => <AskCard ask={ask()} colors={pageColors()} />}</Each>
            <If when={questions().length === 0}>
              <View style={{ padding: 20, gap: 12, alignItems: "flex-start" }}>
                <Text style={{ fontSize: 17, fontWeight: 600, color: pageColors().text }}>{t("install.done")}</Text>
                <View style={{ width: 120, flexDirection: "row" }}><Act colors={pageColors()} title={t("install.close")} onPress={props.done} /></View>
              </View>
            </If>
          </Scroll>
        }
      >
        <Scroll style={{ flex: 1 }}>
          <Each of={props.tools} key={(tool) => tool.folder ?? tool.id}>{(tool) => <About tool={tool()} keys={keys()} choose={(id, next) => keys.update((all) => ({ ...all, [id]: next }))} />}</Each>
        </Scroll>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 20, paddingVertical: 14, borderTopWidth: 1, borderColor: alpha(pageColors().text, 0.1) }}>
          <If when={failed()}><Text accessibilityLiveRegion="polite" style={{ flex: 1, fontSize: 13, color: pageColors().text }}>{t("install.failed", { reason: failed() })}</Text></If>
          <Act colors={pageColors()} title={t("card.cancel")} onPress={props.done} />
          <If when={good().length}>
            <Act
              colors={pageColors()}
              title={good().length === 1 ? t("install.one", { name: good()[0]!.name }) : t("install.many", { count: good().length })}
              strong
              onPress={install}
            />
          </If>
        </View>
      </If>
    </View>
  );
}

/** 谁做的，从哪来的。 */
export function sourceName(tool: Tool): string {
  if (tool.source === "official") return t("card.official");
  if (tool.source === "listed") return t("card.listed", { author: tool.repo ?? "" });
  if (tool.source === "github") return t("card.github", { author: tool.repo ?? "" });
  return t(tool.source === "file" ? "card.file" : "card.unlisted");
}

export const sizeText = (bytes: number) => (bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`);

/** 作者建议的键：能改，能去掉，点安装才生效。 */
function SuggestedKeys(props: { tool: Tool; keys: Record<string, string>; choose: (command: string, keys: string) => void }) {
  const c = pageColors;
  const bare = signal("");
  const lines = () => seen(props.tool).filter((one) => one.suggested);
  const others = (id: string) => Object.entries(props.keys).filter(([command, keys]) => command !== id && keys).map(([command, keys]) => ({ command, title: lines().find((one) => one.id === command)?.title ?? command, keys }));
  const note = (id: string, suggested: string) => {
    if (bare() === id) return t("hotkey.bare");
    const mine = props.keys[id] ?? "";
    const owner = takenBy(mine || suggested, props.tool.id, others(id));
    if (owner) return t(mine ? "hotkey.clash" : "install.keyTaken", { name: owner, keys: keymap.label(suggested) });
    return !mine && screenReaderEnabled() ? t("install.keyVoiceOver", { keys: keymap.label(suggested) }) : undefined;
  };
  const record = (id: string, keys: string) => {
    const works = !keys || globalKeys(keys);
    bare.set(works ? "" : id);
    if (works) props.choose(id, keys);
  };
  return (
    <If when={lines().length}>
      <View style={{ gap: 6, paddingTop: 6 }}>
        <Heading colors={c()}>{t("install.keys")}</Heading>
        <Text style={{ fontSize: 12, color: c().sub }}>{t("install.keysNote")}</Text>
        <Group colors={c()}>
          <Each of={lines()} key={(one) => one.id}>
            {(one) => (
              <Line colors={c()} title={one().title} note={note(one().id, one().suggested!)}>
                <View style={{ width: 122 }}><KeyField colors={c()} label={t("card.hotkey", { name: one().title })} value={props.keys[one().id] ?? ""} onChange={(keys) => record(one().id, keys)} /></View>
                <View style={{ width: 24, height: 24 }}>
                  <If when={props.keys[one().id]}>
                    <View role="button" accessibilityLabel={t("hotkey.clear", { name: one().title })} onPress={() => record(one().id, "")} hoverStyle={{ backgroundColor: c().selected }} style={{ width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center" }}>
                      <Symbol name="xmark" size={9} color={c().sub} or="×" />
                    </View>
                  </If>
                </View>
              </Line>
            )}
          </Each>
        </Group>
      </View>
    </If>
  );
}

/** 语言的名字用那种语言自己的写法。 */
export const languageName = (tag: string) => ({ zh: "简体中文", "zh-Hans": "简体中文", "zh-CN": "简体中文", "zh-Hant": "繁體中文", "zh-TW": "繁體中文", en: "English", ja: "日本語", ko: "한국어", fr: "Français", de: "Deutsch", es: "Español", "pt-BR": "Português (Brasil)", ru: "Русский", it: "Italiano" })[tag] ?? tag;

function About(props: { tool: Tool; keys: Record<string, string>; choose: (command: string, keys: string) => void }) {
  const facts = () => [
    sourceName(props.tool),
    t("card.version", { version: props.tool.version ?? "" }),
    t("install.size", { size: sizeText(props.tool.size ?? 0) }),
    t("install.category", { name: t(`category.${props.tool.category}`) }),
  ];
  return (
    <View style={{ paddingHorizontal: 20, paddingVertical: 16, gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 14, paddingBottom: 6 }}>
        <Badge size={52} color={props.tool} icon={props.tool.commands[0]?.icon} />
        <View style={{ flex: 1, gap: 3 }}>
          <Text role="header" style={{ fontSize: 20, fontWeight: 700, color: pageColors().text }}>{props.tool.name}</Text>
          <Text style={{ fontSize: 12, color: pageColors().sub }}>{facts().join("，")}</Text>
        </View>
      </View>
      <If
        when={!props.tool.problem}
        else={
          <Text style={{ fontSize: 13, color: pageColors().text }}>
            {props.tool.problem ? t(props.tool.problem.key, { detail: props.tool.problem.detail }) : ""}
          </Text>
        }
      >
        <Text style={{ fontSize: 13, color: pageColors().text }}>{props.tool.summary ?? ""}</Text>
        <If when={props.tool.languages?.length}>
          <Text style={{ fontSize: 12, color: pageColors().sub }}>{t("install.languages", { names: props.tool.languages!.map(languageName).join(t("install.and")) })}</Text>
        </If>
        <If when={props.tool.background}>
          <Text style={{ fontSize: 13, color: pageColors().text }}>{t("install.background")}</Text>
        </If>
        <If when={canLeak(props.tool)}>
          <Text style={{ fontSize: 13, fontWeight: 600, color: pageColors().text }}>{t("install.leak")}</Text>
        </If>
        <If when={props.tool.permissions?.length}>
        <Group colors={pageColors()}>
        <Each of={props.tool.permissions!} key={(p) => p.name}>
          {(permission) => (
            <Line colors={pageColors()} title={permissionName(permission().name)} note={permission().why}>
              <Text style={{ fontSize: 13, color: pageColors().sub }}>{t(permission().sensitive ? "install.asksLater" : "install.agrees")}</Text>
            </Line>
          )}
        </Each>
        </Group>
        </If>
        <SuggestedKeys tool={props.tool} keys={props.keys} choose={props.choose} />
      </If>
    </View>
  );
}
