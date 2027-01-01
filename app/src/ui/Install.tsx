// 安装页。所有来源都先到这里：先看清楚它是什么、要什么，再装；后台工具装好接着问权限。
import { Tools } from "atlas-native";
import { keymap, platform, Scroll, screenReaderEnabled, signal, Text, untracked, View } from "nsh";
import { Window, type WindowRef } from "nsh/desktop";
import { canBar, inBar, showInBar } from "../bar";
import { t } from "../text";
import { agreeKeys, firstKeys, globalKeys, takenBy } from "../hotkeys";
import { invite, run, start } from "../runner";
import { languages, shortcut } from "../settings";
import { pageColors } from "../state";
import { reasonOf, refreshMarket } from "../market";
import { type Command, fromNative, mainOf, refreshTools, runsWhen, seen, startsItself, type Tool, toolOf } from "../tools";
import { effectText } from "./AiDoor";
import { Act, Acts, BARE, Dialog } from "./Dialog";
import { edge, Group, Heading, KeyField, Keys, Line, Symbol, Toggle } from "./parts";
import { opensAt } from "./place";
import { Badge } from "./RowIcon";
import { AskRow, PermissionIcon, permissionName } from "./Permissions";

let installWindow: WindowRef | undefined;
const WIDE = 480;
/** 内容最多多高，再多就滚。 */
const TALL = 540;

/** 装好以后的那一页正替它问权限的工具，授权小窗就不再问一遍。 */
const asking = signal<string[]>([]);
export const installing = (tool: string) => asking().includes(tool);

export async function openInstall(folders: string[]): Promise<void> {
  const found = await Promise.all(folders.map(async (folder) => fromNative(await Tools.inspect(folder, languages()))));
  installWindow?.close();
  const opened = Window.open(() => <Install tools={found} done={() => opened.close()} />, {
    id: "install", title: t("install.title"), ...BARE, defaultSize: { width: WIDE, height: 420 }, sizeToContent: "height", resizable: false,
    defaultPosition: opensAt({ width: WIDE, height: 420 }),
  });
  installWindow = opened;
  opened.on("close", () => asking.set([]));
  opened.focus();
}

/** 既看得到隐私内容，又能联网。 */
const canLeak = (tool: Tool) =>
  !!tool.permissions?.some((p) => p.name.startsWith("network:")) && !!tool.permissions.some((p) => p.sensitive);

export function Install(props: { tools: Tool[]; done: () => void }) {
  const installed = signal<string[]>([]);
  const failed = signal("");
  const good = () => props.tools.filter((tool) => !tool.problem);
  const only = () => (props.tools.length === 1 ? props.tools[0]! : undefined);
  const keys = signal(firstKeys(untracked(good)));
  /** 一个装不上，别的照样装；装上了的往下走，没装上的说清楚。 */
  const install = () => {
    const ids: string[] = [];
    const lost: string[] = [];
    for (const tool of good()) {
      try {
        ids.push(Tools.install(tool.folder!));
      } catch (error) {
        lost.push(good().length > 1 ? t("welcome.lost", { name: tool.name, reason: reasonOf(error) }) : reasonOf(error));
      }
    }
    failed.set(lost.join("\n"));
    if (!ids.length) return;
    try {
      agreeKeys(Object.fromEntries(Object.entries(keys()).filter(([command]) => ids.some((id) => command.startsWith(`${id}/`)))));
      refreshTools();
      for (const tool of good()) if (ids.includes(tool.id)) if (canBar(tool) && wantsBar(tool) !== inBar(tool.id)) showInBar(tool.id, wantsBar(tool));
      barChoice.set({});
      // 先占住，工具一启动就会来问
      asking.set(ids.filter((id) => startsItself(toolOf(id))));
      for (const id of asking()) {
        invite(id, 10);
        start(id);
      }
      refreshMarket();
      installed.set(ids);
    } catch (error) {
      failed.set(reasonOf(error));
    }
  };
  return (
    <Dialog width={WIDE} tint={only()}>
      <If when={installed().length === 0} else={<Installed ids={installed()} lost={failed()} done={props.done} />}>
        <Scroll style={{ maxHeight: TALL }}>
          <If when={only()} else={<Several tools={props.tools} keys={keys()} choose={(id, next) => keys.update((all) => ({ ...all, [id]: next }))} />}>
            {(tool) => (
              <View style={{ padding: 24, gap: 18 }}>
                <Head tool={tool()} />
                <About tool={tool()} keys={keys()} choose={(id, next) => keys.update((all) => ({ ...all, [id]: next }))} />
              </View>
            )}
          </If>
        </Scroll>
        <View style={{ paddingHorizontal: 24, paddingTop: 12, paddingBottom: 20, gap: 12 }}>
          <If when={failed()}><Text accessibilityLiveRegion="polite" style={{ fontSize: 13, lineHeight: 19, color: pageColors().text }}>{t("install.failed", { reason: failed() })}</Text></If>
          <Acts>
            <Act colors={pageColors()} title={t("card.cancel")} onPress={props.done} />
            <If when={good().length}>
              <Act colors={pageColors()} title={good().length === 1 ? t("install.one", { name: good()[0]!.name }) : t("install.many", { count: good().length })} strong onPress={install} />
            </If>
          </Acts>
        </View>
      </If>
    </Dialog>
  );
}

/** 装好了：还差哪项权限，现在能做什么。 */
function Installed(props: { ids: string[]; lost: string; done: () => void }) {
  const c = pageColors;
  const all = () => props.ids.flatMap((id) => toolOf(id) ?? []);
  const only = () => (all().length === 1 ? all()[0]! : undefined);
  /** 后台工具一装好就要用的那几项，定了也留在原处。 */
  const wanted = untracked(() => all().flatMap((tool) => (startsItself(tool) ? (tool.permissions ?? []).filter((p) => p.sensitive && !p.decision).map((p) => ({ tool: tool.id, permission: p.name })) : [])));
  const doable = (tool: Tool) => {
    const first = mainOf(tool);
    return first ? [first, ...seen(tool).filter((one) => one.id !== first.id && !one.preview)].slice(0, CAN) : [];
  };
  const go = (command: string) => {
    props.done();
    run(command);
  };
  return (
    <View style={{ paddingTop: 30, paddingBottom: 20, gap: 20 }}>
      <View style={{ paddingHorizontal: 24, gap: 14, alignItems: "center" }}>
        <If when={only()} else={
          <View style={{ height: 56, flexDirection: "row" }}>
            <Each of={all().slice(0, 5)} key={(tool) => tool.id}>{(tool, i) => <View style={{ marginLeft: i() ? -14 : 0 }}><Badge size={56} color={tool()} /></View>}</Each>
          </View>
        }>
          {(tool) => (
            <View style={{ width: 72, height: 72 }}>
              <Badge size={72} color={tool()} />
              <View style={{ position: "absolute", right: -6, bottom: -6, width: 26, height: 26, borderRadius: 13, borderWidth: 3, borderColor: c().panel, alignItems: "center", justifyContent: "center", backgroundColor: "#248A3D" }}><Symbol name="checkmark" size={10} color="#FFFFFF" /></View>
            </View>
          )}
        </If>
        <View style={{ gap: 5, alignItems: "center" }}>
          <Text role="header" accessibilityLiveRegion="polite" style={{ fontSize: 19, fontWeight: 700, textAlign: "center", color: c().text }}>{only() ? t("install.doneOne", { name: only()!.name }) : t("install.doneMany", { count: all().length })}</Text>
          <Text style={{ maxWidth: 360, fontSize: 13, lineHeight: 19, textAlign: "center", color: c().sub }}>{t(wanted.length ? "install.needs" : "install.find", { keys: keymap.label(shortcut()) })}</Text>
          <If when={props.lost}><Text accessibilityLiveRegion="polite" style={{ maxWidth: 400, fontSize: 13, lineHeight: 19, textAlign: "center", color: c().text }}>{t("install.failed", { reason: props.lost })}</Text></If>
        </View>
      </View>
      <Scroll style={{ maxHeight: 320 }}>
        <View style={{ paddingHorizontal: 24, gap: 18 }}>
          <If when={wanted.length}>
            <View style={{ padding: 14, gap: 16, borderRadius: 14, backgroundColor: c().water, boxShadow: edge() }}>
              <Each of={wanted} key={(ask) => `${ask.tool} ${ask.permission}`}>{(ask) => <AskRow ask={ask()} colors={c()} />}</Each>
            </View>
          </If>
          <View style={{ marginHorizontal: -8 }}>
            <If when={only()} else={<Each of={all()} key={(tool) => tool.id}>{(tool) => <Can tool={tool()} title={tool().name} command={mainOf(tool())} go={go} />}</Each>}>
              {(tool) => <Each of={doable(tool())} key={(one) => one.id}>{(one) => <Can tool={tool()} title={one().title} command={one()} go={go} />}</Each>}
            </If>
          </View>
        </View>
      </Scroll>
      <View style={{ paddingHorizontal: 24 }}>
        <Acts>
          <Act colors={c()} title={t("install.close")} onPress={props.done} />
          <If when={only() && mainOf(only()!)}>{(command) => <Act colors={c()} title={t("install.open", { name: only()!.name })} strong onPress={() => go(command().id)} />}</If>
        </Acts>
      </View>
    </View>
  );
}
/** 装好以后列几条能做的。 */
const CAN = 4;

/** 一条能做的事，点了就做，右边是它的键。 */
function Can(props: { tool: Tool; title: string; command?: Command; go: (command: string) => void }) {
  const c = pageColors;
  return (
    <View
      role="button"
      accessibilityLabel={props.title}
      disabled={!props.command}
      onPress={() => props.command && props.go(props.command.id)}
      hoverStyle={{ backgroundColor: c().selected }}
      style={{ minHeight: 40, paddingHorizontal: 8, gap: 12, borderRadius: 10, flexDirection: "row", alignItems: "center" }}
    >
      <Badge size={26} color={props.tool} icon={props.command?.icon} />
      <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: c().text }}>{props.title}</Text>
      <If when={props.command?.hotkey}>{(keys) => <Keys keys={keys()} colors={c()} />}</If>
      <Symbol name="chevron.right" size={10} color={c().sub} />
    </View>
  );
}

/** 一次装好几个：一行一个，点开看它要什么。 */
function Several(props: { tools: Tool[]; keys: Record<string, string>; choose: (command: string, keys: string) => void }) {
  const c = pageColors;
  const open = signal("");
  return (
    <View style={{ padding: 24, gap: 14 }}>
      <View style={{ gap: 4 }}>
        <Text role="header" style={{ fontSize: 19, fontWeight: 700, color: c().text }}>{t("install.several", { count: props.tools.length })}</Text>
        <Text style={{ fontSize: 13, color: c().sub }}>{t("install.severalNote")}</Text>
      </View>
      <View style={{ marginHorizontal: -8 }}>
        <Each of={props.tools} key={(tool) => tool.folder ?? tool.id}>
          {(tool) => {
            const on = () => open() === tool().id;
            return (
              <View>
                <View role="button" accessibilityLabel={tool().name} accessibilityState={{ expanded: on() }} onPress={() => open.set(on() ? "" : tool().id)} hoverStyle={{ backgroundColor: c().selected }} style={{ padding: 8, gap: 12, borderRadius: 10, flexDirection: "row", alignItems: "center" }}>
                  <Badge size={34} color={tool()} off={Boolean(tool().problem)} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={{ fontSize: 13, fontWeight: 600, color: c().text }}>{tool().name}</Text>
                    <Text style={{ fontSize: 12, numberOfLines: 1, color: c().sub }}>{tool().summary ?? ""}</Text>
                  </View>
                  <Symbol name={on() ? "chevron.down" : "chevron.right"} size={10} color={c().sub} />
                </View>
                <If when={on() || tool().problem}><View style={{ paddingLeft: 54, paddingRight: 8, paddingTop: 6, paddingBottom: 14, gap: 14 }}><About tool={tool()} keys={props.keys} choose={props.choose} /></View></If>
              </View>
            );
          }}
        </Each>
      </View>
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
                      <Symbol name="xmark" size={9} color={c().sub} />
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

/** 图标、名字、谁做的。 */
function Head(props: { tool: Tool }) {
  const facts = () => [...(props.tool.problem ? [] : [t(`category.${props.tool.category}`)]), t("card.version", { version: props.tool.version ?? "" }), sizeText(props.tool.size ?? 0)];
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 18 }}>
      <Badge size={68} color={props.tool} />
      <View style={{ flex: 1, gap: 3 }}>
        <Text role="header" style={{ fontSize: 21, fontWeight: 700, color: pageColors().text }}>{props.tool.name}</Text>
        <Text style={{ fontSize: 13, color: pageColors().text }}>{sourceName(props.tool)}</Text>
        <Text style={{ fontSize: 12, color: pageColors().sub }}>{facts().join("，")}</Text>
      </View>
    </View>
  );
}

/** 用户在这页选的要不要放菜单栏；没动过的按作者的建议，装着的按现在的。 */
const barChoice = signal<Record<string, boolean>>({});
const wantsBar = (tool: Tool) => barChoice()[tool.id] ?? (toolOf(tool.id) ? inBar(tool.id) : tool.menuBar?.suggested === true);
/** 它做什么、要什么、想用哪些键。 */
function About(props: { tool: Tool; keys: Record<string, string>; choose: (command: string, keys: string) => void }) {
  const c = pageColors;
  const small = () => [runsWhen(props.tool) !== "never" && t(props.tool.background ? "install.background" : "install.timed"), props.tool.languages?.length && t("install.languages", { names: props.tool.languages.map(languageName).join(t("install.and")) })].filter((one) => typeof one === "string");
  return (
    <If when={!props.tool.problem} else={<Text style={{ fontSize: 13, lineHeight: 19, color: c().text }}>{props.tool.problem ? t(props.tool.problem.key, { detail: props.tool.problem.detail }) : ""}</Text>}>
      <If when={props.tool.summary}>{(summary) => <Text style={{ fontSize: 14, lineHeight: 21, color: c().text }}>{summary()}</Text>}</If>
      <If when={props.tool.permissions?.length}>
        <View style={{ gap: 12 }}>
          <Heading colors={c()}>{t("install.wants")}</Heading>
          <Each of={props.tool.permissions!} key={(p) => p.name}>
            {(permission) => (
              <View style={{ flexDirection: "row", gap: 12 }}>
                <PermissionIcon name={permission().name} colors={c()} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ fontSize: 13, fontWeight: 600, color: c().text }}>{permissionName(permission().name)}</Text>
                  <Text style={{ fontSize: 12, lineHeight: 17, color: c().sub }}>{permission().sensitive ? `${permission().why}${t("install.asksToo")}` : permission().why}</Text>
                </View>
              </View>
            )}
          </Each>
          <If when={canLeak(props.tool)}><Text style={{ fontSize: 13, lineHeight: 19, fontWeight: 600, color: c().text }}>{t("install.leak")}</Text></If>
        </View>
      </If>
      <If when={props.tool.abilities?.length}>
        <View style={{ gap: 5 }}>
          <Heading colors={c()}>{t("install.abilities")}</Heading>
          <Each of={props.tool.abilities!} key={(one) => one.id}>{(one) => <Text style={{ fontSize: 13, lineHeight: 19, color: c().text }}>{`${one().title}（${effectText(one())}）`}</Text>}</Each>
          <Text style={{ fontSize: 12, lineHeight: 17, color: c().sub }}>{t("install.abilitiesNote")}</Text>
        </View>
      </If>
      <SuggestedKeys tool={props.tool} keys={props.keys} choose={props.choose} />
      <If when={canBar(props.tool)}>
        <Group colors={c()}>
          <Line colors={c()} title={t("bar.title")} note={props.tool.menuBar?.note || t("bar.note")}>
            <Toggle label={t("bar.title")} on={wantsBar(props.tool)} onChange={(on) => barChoice.update((all) => ({ ...all, [props.tool.id]: on }))} />
          </Line>
        </Group>
      </If>
      <If when={small().length}><Text style={{ fontSize: 12, lineHeight: 18, color: c().sub }}>{small().join("\n")}</Text></If>
    </If>
  );
}
