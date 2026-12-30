// 自动化的大窗口。每条自动化画成一条从“当”走到“就”的线；场景按先后排着，正在用的写明为什么。
import { accent, Act, ask, Desk, DeskBar, fade, Nothing, page, perform, say, SearchBox, Sheet, SideHead, SideItem, Symbol, Toggle } from "atlas-sdk";
import { type InputRef, type JSX, keymap, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { because, choose, current, manual, raise, scenes, sceneOf, update } from "./director";
import { allowCalendar, app, calendar, change, log, once, rules, wantsCalendar } from "./engine";
import { type Done, sayOnly } from "./only";
import { Tag } from "./parts";
import { closeRule, editRule, isNewRule, nameRule, ruleChanged, RuleEditor, ruleHint, ruleName, ruleOpen, THEN_SYMBOLS, WHEN_SYMBOLS } from "./RuleEditor";
import { lacks, type Rule, sayThen, sayWhen, TEMPLATES } from "./rules";
import { closeScene, editScene, isNewScene, loadNames, nameScene, sceneChanged, SceneEditor, sceneName, sceneOpen, switchNames } from "./SceneEditor";
import { KINDS, sayChanges, sayCondition, type Scene } from "./scenes";

type Page = "rules" | "scenes" | "templates" | "log";
const PAGES: Page[] = ["rules", "scenes", "templates", "log"];
const at = signal<Page>("rules");
const search = signal("");
const fits = (text: string) => text.toLowerCase().includes(search().trim().toLowerCase());

/** 改到一半要走，先问一声。 */
async function leave(): Promise<boolean> {
  if ((ruleChanged() || sceneChanged()) && (await ask(say("改过的还没存，不要了吗？", "Discard your changes?"), [say("不要了", "Discard"), say("接着改", "Keep editing")])) !== 0) return false;
  closeRule();
  closeScene();
  return true;
}
const go = async (next: Page) => { if (await leave()) { search.set(""); at.set(next); if (next === "scenes") loadNames(); } };
const openRule = async (next?: Partial<Rule>) => { if (await leave()) { at.set("rules"); editRule(next); } };
const openScene = async (next?: Scene) => { if (await leave()) { at.set("scenes"); loadNames(); editScene(next); } };

/** 从命令进来：页名，或者 `new`、`new-scene`。 */
export function arrive(id?: string): void {
  if (id === "new") void openRule();
  else if (id === "new-scene") void openScene();
  else if (PAGES.includes(id as Page)) void go(id as Page);
}

export function Board() {
  let box: InputRef | undefined;
  if (at() === "scenes") loadNames();
  const editing = () => ruleOpen() || sceneOpen();
  const failed = () => log().slice(0, 50).filter((one) => !one.ok && Date.now() - one.at < 86_400_000).length;
  const here = { when: "always", scope: "window" } as const;
  PAGES.forEach((one, i) => keymap.bind(`mod+${i + 1}`, () => void go(one), here));
  keymap.bind("mod+n", () => void (at() === "scenes" ? openScene() : openRule()), here);
  keymap.bind("mod+f", () => box?.focus(), here);
  keymap.bind("escape", () => (editing() ? void leave() : search.set("")), here);
  const item = (id: Page, title: string, symbol: string, count?: number) => <SideItem title={title} symbol={symbol} count={count || undefined} on={at() === id} onPress={() => void go(id)} />;
  return (
    <Desk sideWidth={200} side={
      <>
        {item("rules", say("自动化", "Automations"), "arrow.triangle.branch", rules().length)}
        {item("scenes", say("场景", "Scenes"), "square.3.layers.3d", scenes().length)}
        <SideHead>{say("看看", "Browse")}</SideHead>
        {item("templates", say("现成的", "Templates"), "sparkles")}
        {item("log", say("运行记录", "History"), "list.bullet.rectangle", failed())}
      </>
    }>
      <If when={!editing()} else={
        <>
          <DeskBar title={ruleOpen() ? (isNewRule() ? say("新建自动化", "New automation") : say("修改自动化", "Edit automation")) : isNewScene() ? say("新建场景", "New scene") : say("修改场景", "Edit scene")}>
            <Input testID="name" accessibilityLabel={say("名字", "Name")} placeholder={ruleOpen() ? ruleHint() : say("起个名字，例如 工作", "Name it, such as Work")} autoCorrect={false} value={ruleOpen() ? ruleName() : sceneName()} onChange={({ value }) => (ruleOpen() ? nameRule(value) : nameScene(value))} style={{ width: 280, height: 30, paddingHorizontal: 12, borderRadius: 15, fontSize: 13, color: page().text, placeholderColor: page().sub, backgroundColor: page().selected }} />
          </DeskBar>
          <If when={ruleOpen()} else={<SceneEditor done={() => at.set("scenes")} />}><RuleEditor done={() => at.set("rules")} /></If>
        </>
      }>
        <DeskBar title={{ rules: say("自动化", "Automations"), scenes: say("场景", "Scenes"), templates: say("现成的", "Templates"), log: say("运行记录", "History") }[at()]} note={at() === "templates" ? say("点一个，先看看再存", "Pick one, check it, then save") : ""}>
          <If when={at() !== "scenes"}><SearchBox width={180} handle={(node) => (box = node)} label={say("搜索", "Search")} value={search()} onChange={search.set} /></If>
          <If when={at() === "log" && log().length}><Act bare symbol="trash" title={say("清空记录", "Clear history")} onPress={() => log.set([])} /></If>
          <If when={at() === "rules" || at() === "scenes"}><Act strong symbol="plus" title={say("新建", "New")} onPress={() => (at() === "scenes" ? openScene() : openRule())} /></If>
        </DeskBar>
        <If when={at() === "rules"}><Rules /></If>
        <If when={at() === "scenes"}><Scenes /></If>
        <If when={at() === "templates"}><Templates /></If>
        <If when={at() === "log"}><Log /></If>
      </If>
    </Desk>
  );
}

const Body = (props: { children: JSX.Element }) => <Scroll style={{ flex: 1 }}><View style={{ paddingHorizontal: 22, paddingBottom: 24, gap: 10 }}>{props.children}</View></Scroll>;
const None = () => <Nothing symbol="magnifyingglass" title={say("没有找到", "Nothing found")} />;
/** 当什么，就依次做什么。 */
function Line(props: { rule: Pick<Rule, "when" | "only" | "then"> }) {
  return (
    <View style={{ rowGap: 6, columnGap: 7, flexDirection: "row", flexWrap: "wrap", alignItems: "center" }}>
      <Tag strong symbol={WHEN_SYMBOLS[props.rule.when.kind]} text={sayWhen(props.rule.when, app)} />
      <Each of={props.rule.only ?? []} key="index">{(c) => <Tag symbol={KINDS.find((k) => k.value === c().kind)!.symbol} text={sayOnly(c(), app)} />}</Each>
      <Each of={props.rule.then} key="index">
        {(step) => <View style={{ gap: 7, flexDirection: "row", alignItems: "center" }}><Symbol name="arrow.right" size={10} /><Tag symbol={THEN_SYMBOLS[step().kind]} text={sayThen(step(), app)} /></View>}
      </Each>
    </View>
  );
}
/** 记录里那一条是什么结果。 */
const outcome = (one: Done) => (one.skip ? say(`${when(one.at)} 没做，${one.text}`, `Skipped ${when(one.at)}. ${one.text}`) : one.ok ? say(`${when(one.at)} 做过`, `Ran ${when(one.at)}`) : say(`${when(one.at)} 没做成`, `Failed ${when(one.at)}`));
const when = (time: number) => {
  const date = new Date(time);
  const same = date.toDateString() === new Date().toDateString();
  return date.toLocaleString(say("zh-CN", "en-US"), { ...(same ? {} : { month: "numeric", day: "numeric" }), hour: "2-digit", minute: "2-digit", hour12: false });
};

function Rules() {
  const shown = () => rules().filter((rule) => fits(`${rule.name} ${sayWhen(rule.when, app)} ${(rule.only ?? []).map((c) => sayOnly(c, app)).join(" ")} ${rule.then.map((step) => sayThen(step, app)).join(" ")}`));
  const last = (rule: Rule) => log().find((one) => one.name === rule.name);
  return (
    <If when={rules().length} else={
      <Nothing symbol="arrow.triangle.branch" title={say("还没有自动化", "No automations yet")} note={say("定好“当什么发生，就做什么”，以后不用自己动手", "Decide what should happen when something else happens")}>
        <Act strong title={say("从现成的里挑", "Start from a template")} onPress={() => go("templates")} />
        <Act title={say("自己写一条", "Make your own")} onPress={() => openRule()} />
      </Nothing>
    }>
      <If when={shown().length} else={<None />}>
        <Body>
          <If when={wantsCalendar() && calendar() === false}>
            <View role="alert" style={{ paddingHorizontal: 16, paddingVertical: 11, gap: 12, borderRadius: 14, flexDirection: "row", alignItems: "center", backgroundColor: fade(accent(), 0.12) }}>
              <Symbol name="calendar.badge.exclamationmark" size={15} color={accent()} />
              <Text style={{ flex: 1, fontSize: 13, lineHeight: 18, color: page().text }}>{say("还不能读日历，看日程的自动化先不会跑", "Atlas can’t read your calendar yet, so automations that use it won’t run")}</Text>
              <Act strong title={say("允许读日历", "Allow calendar access")} onPress={() => perform(allowCalendar)} />
            </View>
          </If>
          <Each of={shown()} key={(rule) => rule.id}>
            {(rule) => (
              <Sheet style={{ flexDirection: "row", alignItems: "center", opacity: rule().on ? 1 : 0.62 }}>
                <View role="button" accessibilityLabel={say(`修改 ${rule().name}`, `Edit ${rule().name}`)} onPress={() => void openRule(rule())} hoverStyle={{ backgroundColor: page().selected }} style={{ flex: 1, paddingVertical: 12, paddingHorizontal: 16, gap: 9 }}>
                  <View style={{ gap: 10, flexDirection: "row", alignItems: "center" }}>
                    <Text style={{ flexShrink: 1, fontSize: 14, fontWeight: 600, numberOfLines: 1, color: page().text }}>{rule().name}</Text>
                    <If when={last(rule())}>{(one) => <Text style={{ flexShrink: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{outcome(one())}</Text>}</If>
                  </View>
                  <Line rule={rule()} />
                </View>
                <View style={{ paddingHorizontal: 14, gap: 8, flexDirection: "row", alignItems: "center" }}>
                  <Act bare symbol="play.fill" title={say(`现在做一次 ${rule().name}`, `Run ${rule().name} now`)} onPress={() => perform(() => once(rule()))} />
                  <Toggle bare label={rule().name} value={rule().on} onChange={(on) => void perform(async () => { if (on && lacks(rule())) throw new Error(lacks(rule())); await change({ ...rule(), on }); })} />
                </View>
              </Sheet>
            )}
          </Each>
        </Body>
      </If>
    </If>
  );
}

function Templates() {
  const shown = () => TEMPLATES.filter((one) => fits(`${one.name} ${sayWhen(one.when, app)}`));
  return (
    <If when={shown().length} else={<None />}>
      <Scroll style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 22, paddingBottom: 24, gap: 10, flexDirection: "row", flexWrap: "wrap" }}>
          <Each of={shown()} key={(one) => one.name}>
            {(one) => (
              <View role="button" accessibilityLabel={one().name} onPress={() => void openRule(structuredCloneOf(one()))} hoverStyle={{ backgroundColor: page().selected }} style={{ width: "48.8%", minHeight: 92, padding: 14, gap: 10, borderRadius: 14, backgroundColor: page().water }}>
                <Text style={{ fontSize: 14, fontWeight: 600, numberOfLines: 1, color: page().text }}>{one().name}</Text>
                <Line rule={one()} />
              </View>
            )}
          </Each>
        </View>
      </Scroll>
    </If>
  );
}
const structuredCloneOf = <T,>(one: T): T => JSON.parse(JSON.stringify(one)) as T;

function Log() {
  const shown = () => log().filter((one) => fits(`${one.name} ${one.text}`)).slice(0, 200);
  return (
    <If when={shown().length} else={<If when={log().length} else={<Nothing symbol="list.bullet.rectangle" title={say("还没有运行过", "Nothing has run yet")} note={say("每次做了什么、为什么没做，都记在这里", "What ran, and why something was skipped or failed, shows up here")} />}><None /></If>}>
      <Body>
        <Sheet style={{ paddingVertical: 4 }}>
          <Each of={shown()} key={(one) => `${one.at}${one.name}`}>
            {(one) => (
              <View style={{ paddingHorizontal: 16, paddingVertical: 9, gap: 12, flexDirection: "row", alignItems: "flex-start" }}>
                <Text style={{ width: 86, fontSize: 12, lineHeight: 18, fontVariant: ["tabular-nums"], color: page().sub }}>{when(one().at)}</Text>
                <View style={{ width: 16, height: 18, alignItems: "center", justifyContent: "center" }}><Symbol name={one().skip ? "forward.end" : one().ok ? "checkmark.circle" : "exclamationmark.triangle.fill"} size={12} color={one().ok ? page().sub : accent()} /></View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: 600, color: page().text }}>{one().skip ? say(`没做：${one().name}`, `Skipped: ${one().name}`) : one().ok ? one().name : say(`没成：${one().name}`, `Failed: ${one().name}`)}</Text>
                  <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{one().text + ((one().times ?? 1) > 1 ? say(`。连着 ${one().times} 次都是这样`, `. Same reason ${one().times} times in a row`) : "")}</Text>
                </View>
              </View>
            )}
          </Each>
        </Sheet>
      </Body>
    </If>
  );
}

function Scenes() {
  const name = (key: string) => switchNames().find((k) => k.id === key)?.name ?? key;
  const on = () => sceneOf(current().id);
  return (
    <If when={scenes().length} else={
      <Nothing symbol="square.3.layers.3d" title={say("还没有场景", "No scenes yet")} note={say("到公司接上显示器，自动换一套设置；拔掉回家，自动换回来", "Plug in at work and your settings change. Unplug and they change back")}>
        <Act strong title={say("建一个", "Make one")} onPress={() => openScene()} />
      </Nothing>
    }>
      <Body>
        <View accessibilityLiveRegion="polite" style={{ minHeight: 76, paddingHorizontal: 18, paddingVertical: 14, gap: 16, borderRadius: 16, flexDirection: "row", alignItems: "center", backgroundColor: fade(accent(), on() ? 0.18 : 0.08) }}>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={{ fontSize: 20, fontWeight: 700, numberOfLines: 1, color: page().text }}>{on()?.name ?? say("原来的样子", "As it was")}</Text>
            <Text style={{ fontSize: 13, lineHeight: 18, color: page().text }}>{because()}</Text>
          </View>
          <If when={manual()}><Act title={say("回到自动", "Back to automatic")} onPress={() => perform(() => choose(""))} /></If>
          <If when={manual() !== "none"}><Act title={say("都不用，恢复原样", "Turn off and restore")} onPress={() => perform(() => choose("none"))} /></If>
        </View>
        <Each of={scenes()} key={(scene) => scene.id}>
          {(scene) => {
            const mine = () => scene().id === current().id;
            const place = () => scenes().findIndex((one) => one.id === scene().id);
            return (
              <Sheet style={{ flexDirection: "row", alignItems: "center" }}>
                <View role="button" accessibilityLabel={say(`修改 ${scene().name}`, `Edit ${scene().name}`)} onPress={() => void openScene(scene())} hoverStyle={{ backgroundColor: page().selected }} style={{ flex: 1, paddingVertical: 12, paddingHorizontal: 16, gap: 9 }}>
                  <View style={{ gap: 10, flexDirection: "row", alignItems: "center" }}>
                    <Text style={{ flexShrink: 1, fontSize: 14, fontWeight: 600, numberOfLines: 1, color: page().text }}>{scene().name}</Text>
                    <Text style={{ fontSize: 12, color: mine() ? accent() : page().sub }}>{mine() ? say("正在用", "On now") : !scene().conditions.length ? say("手动换", "By hand") : scene().on ? "" : say("不自动用", "Not automatic")}</Text>
                  </View>
                  <View style={{ rowGap: 6, columnGap: 7, flexDirection: "row", flexWrap: "wrap", alignItems: "center" }}>
                    <Each of={scene().conditions} key="index">{(c) => <Tag strong symbol={KINDS.find((k) => k.value === c().kind)!.symbol} text={sayCondition(c(), app)} />}</Each>
                    <If when={scene().conditions.length > 1}><Text style={{ fontSize: 12, color: page().sub }}>{scene().any ? say("有一条就行", "any") : say("全都对上", "all")}</Text></If>
                    <If when={scene().conditions.length}><Symbol name="arrow.right" size={10} /></If>
                    <Each of={sayChanges(scene(), name, app)} key="index">{(text) => <Tag symbol="slider.horizontal.3" text={text()} />}</Each>
                  </View>
                </View>
                <View style={{ paddingHorizontal: 14, gap: 8, flexDirection: "row", alignItems: "center" }}>
                  <If when={place() > 0}><Act bare symbol="arrow.up" title={say("往前排，几个都对上时先用它", "Move up. Higher scenes win")} onPress={() => perform(() => raise(scene()))} /></If>
                  <If when={!mine()}><Act title={say("换到这个", "Switch")} onPress={() => perform(() => choose(scene().id))} /></If>
                  <If when={scene().conditions.length}><Toggle bare label={say(`自动用 ${scene().name}`, `Use ${scene().name} automatically`)} value={scene().on} onChange={(next) => void perform(() => update(scenes().map((one) => (one.id === scene().id ? { ...one, on: next } : one))))} /></If>
                </View>
              </Sheet>
            );
          }}
        </Each>
        <If when={scenes().length > 1}><Text style={{ paddingHorizontal: 4, fontSize: 12, color: page().sub }}>{say("几个都对上时，用排在前面的", "When several match, the one higher up wins")}</Text></If>
      </Body>
    </If>
  );
}
