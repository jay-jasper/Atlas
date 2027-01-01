// 新手教程：单独一个窗口，左边画着在说的事，右边说和做。挑样子、试快捷键、装工具、看权限，最后真的用一遍。
import { Shell, Tools } from "atlas-native";
import { cleanup, computed, Image, type JSX, keymap, Scroll, signal, Text, View } from "nsh";
import { Window, type WindowRef } from "nsh/desktop";
import icon from "../../assets/icon.svg";
import { barFont, plain } from "../launcher";
import { t } from "../text";
import { start } from "../runner";
import { changeShortcut, languages, loadLoginItem, openAtLogin, opensAtLogin, shortcut, shortcutTaken } from "../settings";
import { colors, isPlain, pageColors } from "../state";
import { alpha, THEME_IDS } from "../theme";
import { agreeKeys, firstKeys, isFree, type Wanted } from "../hotkeys";
import { checkMarket, during, fetchOffer, listedPicks, loadBundled, marketTime, type Offer, offers, reasonOf, refreshMarket } from "../market";
import { shelves } from "../picks";
import { commands, fromNative, refreshTools, startsItself, type Tool, toolOf, tools } from "../tools";
import { goTo, knows, lastStep, type Lesson, nextStep, STEPS, welcomeStep } from "../welcome";
import { NEEDS, openGuide } from "./AccessibilityGuide";
import { Act, BARE, Close } from "./Dialog";
import { accent, Group, Heading, KeyField, Keys, Line, Look, Symbol, Toggle } from "./parts";
import { permissionName } from "./Permissions";
import { opensAt } from "./place";
import { Badge } from "./RowIcon";
import { ThemeCard } from "./Settings";
import { Texture } from "./Texture";

const SIZE = { width: 860, height: 560 };
const ART = 320;
/** 重看教程、这次没装新的时，看这几个的权限。 */
const FIRST = ["atlas.clipboard", "atlas.snippets", "atlas.windows"];
const HISTORY = "atlas.clipboard/";

let welcomeWindow: WindowRef | undefined;

export function openWelcome(): void {
  if (welcomeWindow?.state()) return void welcomeWindow.focus();
  goTo("hello");
  void loadLoginItem();
  welcomeWindow = Window.open(() => <Welcome close={() => welcomeWindow?.close()} />, {
    id: "welcome", title: t("welcome.title"), ...BARE, defaultSize: SIZE, minSize: SIZE, maxSize: SIZE, defaultPosition: opensAt(SIZE),
  });
  welcomeWindow.on("close", () => goTo("over"));
  welcomeWindow.focus();
}

export function Welcome(props: { close: () => void }) {
  /** 刚装上的工具。 */
  const installed = signal<string[]>([]);
  keymap.bind("escape", props.close, { when: "always", scope: "window" });
  return (
    <Look.Provider value={pageColors}>
    <View style={{ width: SIZE.width, height: SIZE.height, flexDirection: "row", backgroundColor: pageColors().panel }}>
      <Art />
      <View desktop={{ windowDrag: true }} style={{ flex: 1 }}>
        <View style={{ position: "absolute", top: 14, right: 14, zIndex: 1 }}><Close label={t("welcome.close")} onPress={props.close} /></View>
        <If when={welcomeStep() === "hello"}><Hello /></If>
        <If when={welcomeStep() === "look"}><Choose /></If>
        <If when={welcomeStep() === "shortcut"}><TryShortcut /></If>
        <If when={welcomeStep() === "tools"}><Recommend install={(ids) => installed.update((all) => [...new Set([...all, ...ids])])} /></If>
        <If when={welcomeStep() === "permissions"}><Decide tools={installed()} /></If>
        <If when={welcomeStep() === "try"}><Try close={props.close} /></If>
      </View>
    </View>
    </Look.Provider>
  );
}

/** 右边一页：标题、说明、内容，最下面是走到第几步和两个按钮。 */
function Page(props: { title: string; note: string; next?: string; skip?: string; onNext?: () => void; onSkip?: () => void; /** 这一步里面还有一层时，先退这一层。 */ onBack?: () => void; children?: JSX.Element }) {
  const c = pageColors;
  return (
    <View style={{ flex: 1, paddingTop: 48, paddingHorizontal: 36, paddingBottom: 26, gap: 20 }}>
      <View style={{ gap: 8 }}>
        <Text role="header" style={{ fontSize: 24, fontWeight: 700, color: c().text }}>{props.title}</Text>
        <Text style={{ fontSize: 13, lineHeight: 20, color: c().sub }}>{props.note}</Text>
      </View>
      <View style={{ flex: 1 }}>{props.children}</View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <View accessible accessibilityLabel={t("welcome.step", { at: STEPS.indexOf(welcomeStep() as never) + 1, of: STEPS.length })} style={{ flex: 1, flexDirection: "row", gap: 6 }}>
          <Each of={STEPS}>{(step) => <View style={{ width: step() === welcomeStep() ? 18 : 6, height: 6, borderRadius: 3, backgroundColor: step() === welcomeStep() ? accent() : alpha(c().text, 0.2) }} />}</Each>
        </View>
        <If when={welcomeStep() !== "hello"}><Act colors={c()} title={t("welcome.back")} onPress={props.onBack ?? lastStep} /></If>
        <If when={props.skip}>{(skip) => <Act colors={c()} title={skip()} onPress={props.onSkip ?? nextStep} />}</If>
        <If when={props.next}>{(next) => <Act colors={c()} title={next()} strong onPress={props.onNext ?? nextStep} />}</If>
      </View>
    </View>
  );
}

/** 左边的画，颜色跟着选的主题马上变。 */
function Art() {
  const system = () => isPlain();
  const ink = () => (system() ? pageColors() : colors());
  return (
    <View
      accessible={false}
      desktop={{ windowDrag: true }}
      style={{
        width: ART, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: system() ? pageColors().water : colors().panel,
        backgroundImage: `linear-gradient(150deg, ${alpha(accent(), 0.1)}, ${alpha(accent(), 0.38)})`,
      }}
    >
      <If when={!system()}><Texture /></If>
      <If when={welcomeStep() === "hello"}><Image src={icon} style={{ width: 176, height: 176 }} /></If>
      <If when={welcomeStep() === "look" || welcomeStep() === "try"}><Panel>{welcomeStep() === "look" ? "" : "128 × 1.5"}</Panel></If>
      <If when={welcomeStep() === "shortcut"}><Keys keys={shortcut()} colors={{ ...ink(), land: system() ? pageColors().land : colors().panel }} big /></If>
      <If when={welcomeStep() === "tools"}>
        <View style={{ gap: 14 }}>
          <Each of={drawn()} key={(tool) => tool.id}>{(tool, i) => <View style={{ alignSelf: "flex-start", marginLeft: (i() % 2) * 72, borderRadius: 22, boxShadow: "0 10px 24px rgba(0, 0, 0, 0.18)" }}><Badge size={84} color={tool()} /></View>}</Each>
        </View>
      </If>
      <If when={welcomeStep() === "permissions"}>
        <View style={{ width: 128, height: 128, borderRadius: 64, alignItems: "center", justifyContent: "center", backgroundColor: pageColors().panel, boxShadow: "0 12px 30px rgba(0, 0, 0, 0.16)" }}><Symbol name="hand.raised.fill" size={54} color={accent()} or="✋" /></View>
      </If>
    </View>
  );
}

/** 一小块搜索面板的样子。写了字就带一条结果。 */
function Panel(props: { children: string }) {
  const c = colors;
  const typed = () => props.children;
  return (
    <View style={{ width: 256, borderRadius: typed() ? 18 : 23, overflow: "hidden", backgroundColor: c().panel, boxShadow: `0 0 0 0.5px ${alpha(c().text, 0.18)}, 0 14px 34px rgba(0, 0, 0, 0.22)` }}>
      <View style={{ height: 46, paddingHorizontal: 16, gap: 9, flexDirection: "row", alignItems: "center" }}>
        <Symbol name="magnifyingglass" size={14} color={c().sub} />
        <Text style={{ flex: 1, numberOfLines: 1, fontSize: Math.min(15, barFont()), color: typed() ? c().text : c().sub }}>{typed() || t("menubar.search")}</Text>
      </View>
      <If when={typed()}>
        <View style={{ height: 44, marginHorizontal: 7, marginBottom: 7, paddingHorizontal: 9, gap: 10, borderRadius: 11, flexDirection: "row", alignItems: "center", backgroundColor: c().selected }}>
          <Badge size={26} color="indigo" />
          <Text style={{ fontSize: 15, fontWeight: 600, color: c().text }}>192</Text>
        </View>
      </If>
    </View>
  );
}

function Hello() {
  const lines = [["magnifyingglass", "welcome.find", "welcome.findNote"], ["square.stack.3d.up.fill", "welcome.pick", "welcome.pickNote"], ["hand.raised.fill", "welcome.yours", "welcome.yoursNote"]] as const;
  return (
    <Page title={t("welcome.hello")} note={t("welcome.helloNote")} next={t("welcome.begin")}>
      <View style={{ gap: 20, paddingTop: 6 }}>
        <Each of={lines} key={([symbol]) => symbol}>
          {(line) => (
            <View style={{ flexDirection: "row", gap: 14 }}>
              <View style={{ width: 36, height: 36, borderRadius: 11, alignItems: "center", justifyContent: "center", backgroundColor: alpha(accent(), 0.14) }}><Symbol name={line()[0]} size={16} color={accent()} /></View>
              <View style={{ flex: 1, gap: 3 }}>
                <Text style={{ fontSize: 14, fontWeight: 600, color: pageColors().text }}>{t(line()[1])}</Text>
                <Text style={{ fontSize: 13, lineHeight: 19, color: pageColors().sub }}>{t(line()[2])}</Text>
              </View>
            </View>
          )}
        </Each>
      </View>
    </Page>
  );
}

function Choose() {
  return (
    <Page title={t("welcome.look")} note={t("welcome.lookNote")} next={t("welcome.continue")}>
      <Scroll style={{ flex: 1 }}>
        <View role="radiogroup" accessibilityLabel={t("theme.title")} style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 14 }}>
          <Each of={THEME_IDS}>{(id) => <ThemeCard id={id()} />}</Each>
        </View>
      </Scroll>
    </Page>
  );
}

function TryShortcut() {
  const refused = signal("");
  const note = () => {
    if (refused()) return t("shortcut.refused", { keys: keymap.label(refused()) });
    return shortcutTaken() ? t("shortcut.taken") : t("welcome.other");
  };
  const c = pageColors;
  return (
    <Page title={shortcutTaken() ? t("welcome.taken", { keys: keymap.label(shortcut()) }) : t("welcome.press", { keys: keymap.label(shortcut()) })} note={t("welcome.pressWhy")} skip={t("welcome.skip")}>
      <Group colors={c()}>
        <Line colors={c()} title={t("shortcut.open")} note={note()}>
          <KeyField colors={c()} label={t("shortcut.open")} value={shortcut()} onChange={async (keys) => refused.set((await changeShortcut(keys)) ? "" : keys)} />
        </Line>
      </Group>
    </Page>
  );
}

/** 按用途搭好的几组，和正在看的是哪组。左边的画也要用。 */
const sets = computed(() => shelves(listedPicks(), offers()));
const opened = signal("");
/** 只有一组就不用挑了。 */
const group = () => (sets().length === 1 ? sets()[0] : sets().find((one) => one.title === opened()));
/** 左边画哪几个工具的图标，跟着右边在看的那一组换。 */
const drawn = (): Offer[] => (group()?.offers ?? [...new Set(sets().map((one) => one.offers[0]!))]).slice(0, 3);

/** 先挑想用来做什么，再从那一组里挑工具。哪个都不替用户勾；要用到什么，勾之前就看得到。 */
function Recommend(props: { install: (ids: string[]) => void }) {
  const c = pageColors;
  const picked = signal<string[]>([]);
  opened.set("");
  const busy = signal(false);
  const failed = signal("");
  refreshMarket();
  void loadBundled();
  if (!marketTime()) void checkMarket(); // 没联网时，只有随应用来的那几个
  const has = (id: string) => toolOf(id) !== undefined;
  const wanted = () => offers().filter((offer) => picked().includes(offer.id) && !has(offer.id));
  const countIn = (list: Offer[]) => list.filter((offer) => picked().includes(offer.id) && !has(offer.id)).length;
  const pick = (ids: string[], on: boolean) => picked.update((all) => [...all.filter((id) => !ids.includes(id)), ...(on ? ids : [])]);
  const install = async () => {
    if (busy()) return;
    busy.set(true);
    failed.set("");
    const lost: string[] = [];
    const ready: Tool[] = [];
    for (const offer of wanted()) {
      try {
        const tool = fromNative(await Tools.inspect(await during(offer.id, () => fetchOffer(offer)), languages()));
        if (tool.problem) throw new Error(t(tool.problem.key, { detail: tool.problem.detail }));
        // 刚才没列出来的权限，不能悄悄带进来
        if (tool.permissions?.some((p) => !offer.permissions?.some((one) => one.name === p.name))) throw new Error(t("welcome.changed"));
        ready.push(tool);
      } catch (error) {
        lost.push(t("welcome.lost", { name: offer.name, reason: reasonOf(error) }));
      }
    }
    const keys = firstKeys(ready);
    const done: string[] = [];
    for (const tool of ready) {
      try {
        done.push(await Tools.install(tool.folder!));
      } catch (error) {
        lost.push(t("welcome.lost", { name: tool.name, reason: reasonOf(error) }));
      }
    }
    agreeKeys(Object.fromEntries(Object.entries(keys).filter(([command]) => done.some((id) => command.startsWith(`${id}/`)))));
    refreshTools();
    refreshMarket();
    props.install(done);
    busy.set(false);
    if (lost.length) failed.set(lost.join("\n"));
    else nextStep();
  };
  /** 装上会启用哪些键，被占着的不算。 */
  const keysOf = (offer: Offer) => {
    const others = wanted().filter((one) => one.id !== offer.id).flatMap((one) => (one.actions ?? []).flatMap((a): Wanted[] => (a.keys ? [{ command: one.id, title: a.title, keys: a.keys }] : [])));
    const mine = (offer.actions ?? []).filter((a) => a.keys && isFree(a.keys, offer.id, others)).map((a) => t("welcome.key", { name: a.title, keys: keymap.label(a.keys!) }));
    return mine.length ? t(mine.length > 3 ? "welcome.keysMore" : "welcome.keys", { list: mine.slice(0, 3).join(t("install.and")), count: mine.length }) : "";
  };
  const needsOf = (offer: Offer) => (offer.permissions?.length ? t("welcome.uses", { list: offer.permissions.map((p) => permissionName(p.name)).join(t("install.and")) }) : t("welcome.usesNone"));
  const some = () => wanted().length > 0;
  /** 已经有工具的，不装新的也往下走；一个都没有，权限那一步就没东西可看。 */
  const any = () => tools().length > 0;
  return (
    <Page
      title={group()?.title ?? t("welcome.tools")} note={t(group() ? "welcome.groupNote" : "welcome.toolsNote")}
      onBack={group() && sets().length > 1 ? () => opened.set("") : undefined}
      skip={some() || !any() ? t("welcome.none") : undefined} onSkip={() => (any() ? nextStep() : goTo("try"))}
      next={busy() ? t("market.loading") : some() ? t("welcome.install", { count: wanted().length }) : any() ? t("welcome.continue") : undefined} onNext={some() ? () => void install() : nextStep}
    >
      <If when={failed()}><Text accessibilityLiveRegion="polite" style={{ marginBottom: 10, fontSize: 13, lineHeight: 19, color: c().text }}>{t("install.failed", { reason: failed() })}</Text></If>
      <If when={sets().length} else={
        <View style={{ gap: 12, alignItems: "flex-start" }}>
          <Text style={{ fontSize: 13, color: c().text }}>{t("market.never")}</Text>
          <Act colors={c()} title={t("market.retry")} onPress={() => void checkMarket()} />
        </View>
      }>
        <Scroll style={{ flex: 1 }}>
          <If when={group()} else={
            <Group colors={c()}>
              <Each of={sets()} key={(one) => one.title}>
                {(one) => <Purpose title={one().title} note={one().note} symbol={one().symbol} offers={one().offers} count={countIn(one().offers)} press={() => opened.set(one().title)} />}
              </Each>
            </Group>
          }>
            {(one) => {
              const free = () => one().offers.filter((offer) => !has(offer.id)).map((offer) => offer.id);
              const full = () => free().every((id) => picked().includes(id));
              return (
                <View style={{ gap: 10 }}>
                  <If when={free().length > 1}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                      <Text style={{ flex: 1, fontSize: 12, color: c().sub }}>{t("welcome.picked", { count: countIn(one().offers), of: free().length })}</Text>
                      <Act small colors={c()} title={t(full() ? "welcome.noneOf" : "welcome.all")} onPress={() => pick(free(), !full())} />
                    </View>
                  </If>
                  <Group colors={c()}>
                    <Each of={one().offers} key={(offer) => offer.id}>
                      {(offer) => (
                        <Line colors={c()} title={offer().name} note={[offer().summary, needsOf(offer()), keysOf(offer())].filter(Boolean).join("\n")} icon={<Badge size={34} color={offer()} />}>
                          <If when={!has(offer().id)} else={<Text style={{ fontSize: 13, color: c().sub }}>{t("market.installed")}</Text>}>
                            <Toggle label={offer().name} on={picked().includes(offer().id)} onChange={(on) => pick([offer().id], on)} />
                          </If>
                        </Line>
                      )}
                    </Each>
                  </Group>
                </View>
              );
            }}
          </If>
        </Scroll>
      </If>
    </Page>
  );
}

/** 一种用途：做什么，有哪几个工具，点开去挑。 */
function Purpose(props: { title: string; note: string; symbol: string; offers: Offer[]; count: number; press: () => void }) {
  const c = pageColors;
  return (
    <View
      role="button" accessibilityLabel={props.title} onPress={props.press} hoverStyle={{ backgroundColor: alpha(c().text, 0.04) }}
      style={{ minHeight: 62, paddingVertical: 10, paddingHorizontal: 14, gap: 12, flexDirection: "row", alignItems: "center", borderBottomWidth: 1, borderColor: alpha(c().text, 0.1) }}
    >
      <View style={{ width: 34, height: 34, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: alpha(accent(), 0.14) }}><Symbol name={props.symbol} size={15} color={accent()} /></View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ fontSize: 13, fontWeight: 600, color: c().text }}>{props.title}</Text>
        <Text style={{ fontSize: 12, lineHeight: 17, color: c().sub }}>{props.count ? t("welcome.chose", { count: props.count }) : props.note}</Text>
      </View>
      <View accessible={false} style={{ flexDirection: "row", gap: 4 }}><Each of={props.offers.slice(0, 4)} key={(offer) => offer.id}>{(offer) => <Badge size={20} color={offer()} />}</Each></View>
      <Symbol name="chevron.right" size={10} color={c().sub} or="›" />
    </View>
  );
}

function Decide(props: { tools: string[] }) {
  const c = pageColors;
  /** 刚装的；重看教程时是已经有的那几个。 */
  const tools = () => (props.tools.length ? props.tools : FIRST).map((id) => toolOf(id)).filter((tool) => tool !== undefined);
  // 都选完了才开始运行，这样不会再弹窗问一遍
  const done = () => {
    for (const id of props.tools) if (startsItself(toolOf(id))) start(id);
    nextStep();
  };
  const controls = () => tools().some((tool) => tool.permissions?.some((p) => NEEDS.includes(p.name) && p.decision !== "denied"));
  const access = signal(Shell.accessibility());
  const timer = setInterval(() => access.set(Shell.accessibility()), 1000);
  cleanup(() => clearInterval(timer));
  return (
    <Page title={t("welcome.permissions")} note={t("welcome.permissionsNote")} next={t("welcome.continue")} onNext={done}>
      <Scroll style={{ flex: 1 }}>
        <View style={{ gap: 16 }}>
          <If when={controls()}>
            <Group colors={c()}>
              <Line colors={c()} title={t("permission.system")} note={t("permission.systemNote")} icon={<Image src={icon} style={{ width: 34, height: 34 }} />}>
                <If when={access() !== "all"} else={<Text style={{ fontSize: 13, color: c().sub }}>{t("permission.is.allowed")}</Text>}>
                  <Act colors={c()} title={t("tool.allow")} strong onPress={openGuide} />
                </If>
              </Line>
            </Group>
          </If>
          <Each of={tools()} key={(tool) => tool.id}>
            {(tool) => (
              <View style={{ gap: 6 }}>
                <Heading colors={c()}>{tool().name}</Heading>
                <Group colors={c()}>
                  <Each of={tool().permissions ?? []} key={(p) => p.name}>
                    {(permission) => (
                      <Line colors={c()} title={permissionName(permission().name)} note={permission().why}>
                        <If when={permission().sensitive} else={<Text style={{ fontSize: 13, color: c().sub }}>{t("install.agrees")}</Text>}>
                          <Decision tool={tool().id} name={permission().name} decision={permission().decision} />
                        </If>
                      </Line>
                    )}
                  </Each>
                </Group>
              </View>
            )}
          </Each>
        </View>
      </Scroll>
    </Page>
  );
}

/** 两个都不预选。 */
function Decision(props: { tool: string; name: string; decision: "allowed" | "denied" | null }) {
  const options = [["denied", "ask.deny"], ["allowed", "ask.allow"]] as const;
  return (
    <View role="radiogroup" accessibilityLabel={permissionName(props.name)} style={{ flexDirection: "row", gap: 4 }}>
      <Each of={options} key={([id]) => id}>
        {(option) => {
          const [id, title] = option();
          const on = () => props.decision === id;
          return (
            <View
              role="radio"
              accessibilityLabel={t(title)}
              accessibilityState={{ checked: on() }}
              onPress={() => {
                // 不用 `decide`：那会马上让工具运行，它就接着问还没选的
                Tools.grant(props.tool, props.name, id === "allowed");
                refreshTools();
              }}
              style={{ height: 28, paddingHorizontal: 12, borderRadius: 14, justifyContent: "center", backgroundColor: on() ? pageColors().selected : "transparent", boxShadow: `0 0 0 1px ${on() ? "transparent" : pageColors().selected}` }}
            >
              <Text style={{ fontSize: 13, fontWeight: on() ? 600 : 400, color: pageColors().text }}>{t(title)}</Text>
            </View>
          );
        }}
      </Each>
    </View>
  );
}

/** 真的用一遍：做到一件勾一件。 */
function Try(props: { close: () => void }) {
  const c = pageColors;
  const historyKeys = () => [...commands().values()].find((one) => one.id.startsWith(HISTORY) && one.hotkey)?.hotkey;
  const lessons = (): { id: Lesson; title: string; keys?: string }[] => [
    { id: "open", title: t("welcome.tryOpen"), keys: shortcut() },
    { id: "search", title: t("welcome.trySearch") },
    ...(plain() ? [{ id: "home" as const, title: t("welcome.tryHome"), keys: "down" }] : []),
    ...(historyKeys() ? [{ id: "clipboard" as const, title: t("welcome.tryClipboard"), keys: historyKeys()! }] : []),
  ];
  const all = () => lessons().every((one) => knows(one.id));
  return (
    <Page title={t(all() ? "welcome.great" : "welcome.try")} note={t(all() ? "welcome.greatNote" : "welcome.tryNote")} next={t("install.close")} onNext={props.close}>
      <View style={{ gap: 16 }}>
        <Group colors={c()}>
          <Each of={lessons()} key={(one) => one.id}>
            {(one) => (
              <Line colors={c()} title={one().title} icon={<Tick on={knows(one().id)} />}>
                <If when={one().keys}>{(keys) => <Keys keys={keys()} colors={c()} />}</If>
              </Line>
            )}
          </Each>
        </Group>
        <Group colors={c()}>
          <Line colors={c()} title={t("settings.login")}><Toggle label={t("settings.login")} on={opensAtLogin()} onChange={(on) => void openAtLogin(on)} /></Line>
        </Group>
      </View>
    </Page>
  );
}
const Tick = (props: { on: boolean }) => (
  <View accessible accessibilityLabel={t(props.on ? "welcome.did" : "welcome.todo")} style={{ width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center", backgroundColor: props.on ? "#248A3D" : "transparent", boxShadow: props.on ? "none" : `0 0 0 1.5px ${alpha(pageColors().text, 0.25)}` }}>
    <If when={props.on}><Symbol name="checkmark" size={10} color="#FFFFFF" or="✓" /></If>
  </View>
);
