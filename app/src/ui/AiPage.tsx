// “AI”页：接一次，获准的工具都能用。没接时只有怎么接；接了以后分五栏：我的、接更多、谁在用、用量、让 AI 用 Atlas。
import { Ai } from "atlas-native";
import { cleanup, effect, openUrl, resource, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { ai, type Link, linkOf, loadAi, type Model, presetOf, reason, talkers } from "../ai";
import { isSought } from "../find";
import { pageColors } from "../state";
import { t } from "../text";
import { alpha } from "../theme";
import { toolOf } from "../tools";
import { hasDoor } from "../abilities";
import { Connect, KeyForm } from "./AiConnect";
import { AiDoor } from "./AiDoor";
import { Answer, colorOf, Mark, Note, opened, Part, Said, tab, triedOf, tryOne } from "./AiParts";
import { askers, Usage, Who } from "./AiUsage";
import { accent, Button, Buttons, Choice, fieldStyle, Group, Line, Segments, Symbol, Toggle } from "./parts";
import { PrefToggle, Sure } from "./Pref";

/** 从搜索里点过来的那一项在哪一栏。 */
const WHERE = { "ai.main": "mine", "ai.spare": "mine", "pref.askTab": "mine", "ai.linked": "mine", "ai.more": "more", "ai.byKey": "more", "ai.who": "who", "ai.usage": "usage", "ai.door": "door" } as const;

export function AiPage(props: { install: (tool: string) => void }) {
  void loadAi();
  effect(() => {
    for (const [key, where] of Object.entries(WHERE)) if (isSought(key)) tab.set(where);
  });
  return (
    <If when={ai().links.length} else={
      <>
        {/* 没接 AI 也能让别的 AI 来用 Atlas */}
        <If when={hasDoor()}><Segments colors={pageColors()} label="AI" value={tab() === "door" ? "door" : "mine"} onChange={(next) => tab.set(next)} options={[{ value: "mine" as const, title: t("ai.tab.first") }, { value: "door" as const, title: t("ai.door") }]} /></If>
        <If when={tab() === "door"} else={<><Note>{t("ai.intro")}</Note><Connect first /></>}><AiDoor /></If>
      </>
    }>
      <Segments colors={pageColors()} label="AI" value={tab()} onChange={(next) => tab.set(next)} options={[
        { value: "mine", title: t("ai.tab.mine"), count: ai().links.length },
        { value: "more", title: t("ai.tab.more") },
        { value: "who", title: t("ai.tab.who"), count: askers().length },
        { value: "usage", title: t("ai.usage") },
        ...(hasDoor() || toolOf("atlas.chat")?.enabled ? [{ value: "door" as const, title: t("ai.door") }] : []),
      ]} />
      <If when={tab() === "mine"}><Mine install={props.install} /></If>
      <If when={tab() === "more"}><Connect first={false} /></If>
      <If when={tab() === "who"}><Who /></If>
      <If when={tab() === "usage"}><Usage /></If>
      <If when={tab() === "door"}><AiDoor /></If>
    </If>
  );
}

const modelsOf = (one: Link) => {
  const [fast, good] = [one.fast || one.good, one.good || one.fast];
  return !fast ? t("ai.itsOwn") : fast === good ? fast : t("ai.both", { fast, good: good! });
};

function Mine(props: { install: (tool: string) => void }) {
  const main = () => linkOf(ai().main);
  const others = () => ai().links.filter((one) => one.id !== ai().main);
  return (
    <>
      <If when={main()}>{(one) => <Now link={one()} />}</If>
      <Group colors={pageColors()}>
        <If when={others().length}>
          <Line colors={pageColors()} find="ai.spare" title={t("ai.spare")} note={t("ai.spareNote")}>
            <Choice colors={pageColors()} label={t("ai.spare")} value={others().some((one) => one.id === ai().spare) ? ai().spare! : ""} options={[{ value: "", title: t("ai.spareNone") }, ...others().map((one) => ({ value: one.id, title: one.name }))]} onChange={(id) => void Ai.setSpare(id || null).then(loadAi)} />
          </Line>
        </If>
        <Line colors={pageColors()} find="ai.veil" title={t("ai.veil")} note={t("ai.veilNote")}>
          <Toggle label={t("ai.veil")} on={ai().veil !== false} onChange={(on) => void Ai.setVeil(on).then(loadAi)} />
        </Line>
        <PrefToggle name="askTab" note={t("ai.tabNote")} />
        <If when={!toolOf("atlas.chat")}>
          <Line colors={pageColors()} icon={<Symbol name="bubble.left.and.text.bubble.right" size={16} color={accent()} />} title={t("ai.chat")} note={t("ai.chatNote")}>
            <Button colors={pageColors()} title={t("ai.chatGet")} onPress={() => props.install("atlas.chat")} />
          </Line>
        </If>
      </Group>
      <Part title={t("ai.linked")}>
        <Group colors={pageColors()}>
          <Each of={ai().links} key={(one) => one.id}>{(one) => <Joined link={one()} />}</Each>
        </Group>
      </Part>
    </>
  );
}

/** 现在默认用的那家，和当场问它一句。 */
function Now(props: { link: Link }) {
  const one = () => props.link;
  const text = signal("");
  const focused = signal(false);
  const ask = () => text().trim() && void tryOne(one().id, text().trim());
  return (
    <Group colors={pageColors()}>
      <View style={{ padding: 18, gap: 16 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 15 }}>
          <Mark name={one().name} color={colorOf(one())} size={46} />
          <View style={{ flex: 1, gap: 3 }}>
            <Text style={{ fontSize: 12, color: pageColors().sub }}>{t("ai.mainNote")}</Text>
            <Text style={{ fontSize: 18, fontWeight: 600, numberOfLines: 1, color: pageColors().text }}>{one().name}</Text>
            <Text style={{ fontSize: 12, numberOfLines: 1, color: pageColors().sub }}>{modelsOf(one())}</Text>
          </View>
          <If when={ai().links.length > 1}>
            <Choice colors={pageColors()} label={t("ai.main")} value={one().id} options={ai().links.map((link) => ({ value: link.id, title: link.name }))} onChange={(id) => void Ai.setMain(id).then(loadAi)} />
          </If>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 9 }}>
          <Input accessibilityLabel={t("ai.askHere")} placeholder={t("ai.askHere")} value={text()} onChange={({ value }) => text.set(value)} onSubmit={ask} onFocus={() => focused.set(true)} onBlur={() => focused.set(false)}
            style={{ ...fieldStyle(pageColors(), focused()), flex: 1, height: 34, borderRadius: 9, paddingHorizontal: 11, placeholderColor: pageColors().sub }} />
          <Button colors={pageColors()} title={t("ai.ask")} onPress={ask} />
        </View>
        <Answer id={one().id} />
      </View>
    </Group>
  );
}

/** 一家接入现在怎样。 */
function about(one: Link): string {
  const what = one.kind === "chatgpt" ? t("ai.is.chatgpt")
    : one.kind === "console" ? t("ai.is.console")
    : one.kind === "claude" || one.kind === "codex" ? t(one.how === "plan" ? "ai.is.plan" : one.how === "key" ? "ai.is.ownKey" : "ai.is.command")
    : one.tail ? t("ai.is.key", { tail: one.tail })
    : presetOf(one.preset)?.way === "near" ? t("ai.is.near") : t("ai.is.command");
  return `${what}${t("guide.and")}${t("ai.week", { count: one.week })}`;
}
const Tag = (props: { children: string }) => (
  <View style={{ height: 20, paddingHorizontal: 8, borderRadius: 10, justifyContent: "center", backgroundColor: alpha(pageColors().text, 0.08) }}><Text style={{ fontSize: 11, color: pageColors().sub }}>{props.children}</Text></View>
);

function Joined(props: { link: Link }) {
  const one = () => props.link;
  const open = () => opened() === one().id;
  return (
    <>
      <View role="button" accessibilityLabel={one().name} accessibilityState={{ expanded: open() }} onPress={() => opened.set(open() ? null : one().id)} hoverStyle={{ backgroundColor: alpha(pageColors().text, 0.03) }}>
        <Line colors={pageColors()} icon={<Mark name={one().name} color={colorOf(one())} />} title={one().name} note={about(one())}>
          <If when={one().id === ai().main}><Tag>{t("ai.isMain")}</Tag></If>
          <If when={one().id === ai().spare}><Tag>{t("ai.isSpare")}</Tag></If>
          <Symbol name={open() ? "chevron.up" : "chevron.down"} size={11} color={pageColors().sub} />
        </Line>
      </View>
      <If when={open()}><Details link={one()} /></If>
    </>
  );
}

const CAPS = ["", "20", "50", "100", "200", "500"];
function Details(props: { link: Link }) {
  const { id, kind, preset } = props.link;
  const way = presetOf(preset)?.way;
  const runs = kind === "claude" || kind === "codex" || (way === "command" && kind !== "console");
  const said = signal("");
  const waiting = signal(false);
  const again = signal(false);
  const models = resource(() => (runs ? Promise.resolve([] as Model[]) : Ai.models(id).then((all) => talkers(all as unknown as Model[]), () => [] as Model[])));
  const save = (part: Partial<Link>) => void Ai.save(id, part as never, null).then(loadAi);
  const go = async (work: () => Promise<string>) => {
    if (waiting()) return;
    waiting.set(true);
    said.set("");
    try {
      said.set(await work());
    } catch (error) {
      said.set(reason(error).text);
    }
    waiting.set(false);
  };
  cleanup(() => (waiting() || triedOf(id)?.busy) && Ai.giveUp());
  const login = () => go(async () => {
    if (way === "command") {
      await Ai.signIn(kind);
      return t("ai.inTerminal");
    }
    await Ai.login(id, { login: preset === "openrouter-login" ? "openrouter" : kind } as never);
    await loadAi();
    return t("ai.signedAgain");
  });
  const model = (size: "fast" | "good") => (
    <If when={models()?.length} else={
      <Line colors={pageColors()} title={t(`ai.${size}`)} note={t(`ai.${size}Note`)}><Typed label={t(`ai.${size}`)} hint={t(runs ? "ai.itsOwn" : "ai.modelName")} value={props.link[size] ?? ""} save={(value) => save({ [size]: value })} /></Line>
    }>
      <ModelLine size={size} models={models()!} now={props.link[size] ?? ""} save={(value) => save({ [size]: value })} />
    </If>
  );
  const Told = (told: { children: string }) => <View style={{ paddingHorizontal: 14, paddingVertical: 10 }}><Note>{told.children}</Note></View>;
  return (
    <View style={{ paddingLeft: 38 }}>
      <If when={kind === "chatgpt"}><Told>{t("ai.chatgptNote")}</Told></If>
      <If when={kind === "console"}><Told>{t("ai.consoleNote")}</Told></If>
      {model("fast")}
      {model("good")}
      <If when={[props.link.fast, props.link.good].includes("claude-opus-5-6")}><Told>{t("ai.keeps")}</Told></If>
      <Line colors={pageColors()} title={t("ai.cap")} note={t("ai.capNote")}>
        <Choice colors={pageColors()} label={t("ai.cap")} value={props.link.cap ?? ""} options={CAPS.map((value) => ({ value, title: value ? t("ai.times", { count: value }) : t("ai.capNone") }))} onChange={(cap) => save({ cap })} />
      </Line>
      <Line colors={pageColors()} title={t("ai.name")}><Typed label={t("ai.name")} hint={props.link.name} value={props.link.name} save={(name) => name && save({ name })} /></Line>
      <If when={again()}>
        <View style={{ paddingHorizontal: 14, paddingVertical: 12 }}><KeyForm preset={presetOf(preset)!} link={props.link} done={() => again.set(false)} /></View>
      </If>
      <View style={{ paddingHorizontal: 14, paddingVertical: 12, gap: 11 }}>
        <Answer id={id} />
        <If when={waiting() ? t("ai.waiting") : said()}>{(now) => <Said>{now()}</Said>}</If>
        <Buttons>
          <If when={waiting()} else={
            <>
              <If when={id !== ai().main}><Button colors={pageColors()} title={t("ai.makeMain")} onPress={() => void Ai.setMain(id).then(loadAi)} /></If>
              <If when={!triedOf(id)?.busy}><Button colors={pageColors()} title={t("ai.try")} onPress={() => void tryOne(id, null)} /></If>
              <If when={kind === "chatgpt"}><Button colors={pageColors()} title={t("ai.manage")} onPress={() => openUrl(presetOf("chatgpt")!.page!)} /></If>
              <If when={way === "login" || way === "command"}><Button colors={pageColors()} title={t(way === "command" ? "ai.terminal" : "ai.again")} onPress={() => void login()} /></If>
              <If when={(way === "key" || way === "custom") && !again()}><Button colors={pageColors()} title={t("ai.newKey")} onPress={() => again.set(true)} /></If>
            </>
          }>
            <Button colors={pageColors()} title={t("ai.cancel")} onPress={() => Ai.giveUp()} />
          </If>
          <Sure title={t(kind === "chatgpt" ? "ai.signOut" : "ai.remove")} ask={t("ai.removeSure")} run={() => void go(async () => {
            const told = await Ai.remove(id);
            await loadAi();
            return told ? "" : t("ai.notTold");
          })} />
        </Buttons>
      </View>
    </View>
  );
}

/** 这么多以内用系统的菜单，再多就要能搜。 */
const FEW = 12;
const MOST = 8;
function ModelLine(props: { size: "fast" | "good"; models: Model[]; now: string; save: (id: string) => void }) {
  const open = signal(false);
  const text = signal("");
  const label = () => t(`ai.${props.size}`);
  const nameOf = (id: string) => props.models.find((one) => one.id === id)?.name ?? id;
  const all = () => {
    const words = text().toLowerCase().split(/\s+/).filter(Boolean);
    return props.models.filter((one) => words.every((word) => `${one.id} ${one.name}`.toLowerCase().includes(word)));
  };
  const take = (id: string) => { open.set(false); text.set(""); props.save(id); };
  return (
    <>
      <Line colors={pageColors()} title={label()} note={t(`ai.${props.size}Note`)}>
        <If when={props.models.length > FEW} else={<Choice colors={pageColors()} label={label()} value={props.now} options={withNow(props.models, props.now)} onChange={props.save} />}>
          <Button colors={pageColors()} title={open() ? t("ai.cancel") : nameOf(props.now) || t("ai.pickModel")} label={open() ? undefined : `${label()}，${nameOf(props.now) || t("ai.pickModel")}`} onPress={() => open.set(!open())} />
        </If>
      </Line>
      <If when={open()}>
        <View style={{ paddingHorizontal: 14, paddingVertical: 10, gap: 6 }}>
          <Input autoFocus autoCorrect={false} accessibilityLabel={t("ai.findModel")} placeholder={t("ai.findModel")} value={text()} onChange={({ value }) => text.set(value)} onSubmit={() => all()[0] && take(all()[0]!.id)} style={{ ...fieldStyle(pageColors(), true), height: 30, placeholderColor: pageColors().sub }} />
          <Each of={all().slice(0, MOST)} key={(one) => one.id}>
            {(one) => (
              <View role="button" accessibilityLabel={one().name} onPress={() => take(one().id)} hoverStyle={{ backgroundColor: alpha(pageColors().text, 0.06) }} style={{ height: 28, paddingHorizontal: 8, gap: 8, borderRadius: 7, flexDirection: "row", alignItems: "center" }}>
                <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: pageColors().text }}>{one().name}</Text>
                <If when={one().id === props.now}><Symbol name="checkmark" size={11} color={accent()} /></If>
              </View>
            )}
          </Each>
          <Note>{all().length > MOST ? t("ai.moreModels", { count: all().length - MOST }) : all().length ? "" : t("ai.noModel")}</Note>
        </View>
      </If>
    </>
  );
}
/** 现在选着的不在列表里也要显示出来。 */
const withNow = (models: Model[], now: string) => {
  const all = models.map((one) => ({ value: one.id, title: one.name }));
  return models.some((one) => one.id === now) ? all : [{ value: now, title: now }, ...all];
};
/** 一格字，离开或者回车就存。 */
function Typed(props: { label: string; hint: string; value: string; save: (text: string) => void }) {
  const text = signal(props.value);
  const focused = signal(false);
  const keep = () => text().trim() !== props.value && props.save(text().trim());
  return <Input autoCorrect={false} accessibilityLabel={props.label} placeholder={props.hint} value={text()} onChange={({ value }) => text.set(value)} onSubmit={keep} onFocus={() => focused.set(true)} onBlur={() => { focused.set(false); keep(); }} style={{ ...fieldStyle(pageColors(), focused()), width: 220, placeholderColor: pageColors().sub }} />;
}
