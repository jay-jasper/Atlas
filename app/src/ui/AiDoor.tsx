// “AI”页的“让 AI 用 Atlas”：连哪几个、各能用什么、能直接用哪些文件夹、最近用过什么，和把做过的存成“连着做”。
import { Door } from "atlas-native";
import { Clipboard, cleanup, resource, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { FileDialog } from "nsh/desktop";
import { type Ability, abilityGroups, abilityOf, CHAINS, CHAT, door, type Guest, guestOf, hasDoor, loadDoor, ownerName } from "../abilities";
import { type Chain, type From, type Step } from "../prefs";
import { newChain, play, saveChain } from "../chains";
import { pageColors } from "../state";
import { chinese } from "../settings";
import { t } from "../text";
import { alpha } from "../theme";
import { toolOf } from "../tools";
import { Mark, Note, Part, Said } from "./AiParts";
import { Steps } from "./ChainSteps";
import { Button, Buttons, Empty, fieldStyle, Group, Line, Segments, Symbol, Toggle } from "./parts";
import { Sure } from "./Pref";
import { Badge } from "./RowIcon";

/** 能自己登记的两个。 */
const APPS = [{ id: "claude", name: "Claude Code", color: "#B5573A" }, { id: "codex", name: "Codex", color: "#1F1F1F" }];
const nameOf = (id: string) => (id === CHAT ? t("door.chat") : (guestOf(id)?.name ?? APPS.find((one) => one.id === id)?.name ?? id));
interface Apps { apps: Record<string, "here" | "moved" | "none">; copy: string }

/** 正在看哪一个能用什么。 */
const looking = signal<string | null>(null);

export function AiDoor() {
  const round = signal(0);
  const apps = resource(() => ({ n: round() }), () => Door.apps().then((all) => all as unknown as Apps, () => undefined));
  void loadDoor().catch((error: unknown) => console.warn(String(error)));
  const failed = signal("");
  const busy = signal("");
  const act = async (id: string, work: () => Promise<unknown>) => {
    if (busy()) return;
    busy.set(id);
    failed.set("");
    try {
      await work();
      looking.set(id);
    } catch (error) {
      failed.set(String((error as Error)?.message ?? error).replace(/^(Error: )?(ai:[a-z]+:|failed:)?/, ""));
    }
    busy.set("");
    round.update((n) => n + 1);
    await loadDoor();
  };
  const yes = () => door().guests.filter((one) => one.yes);
  const chosen = () => yes().find((one) => one.id === looking()) ?? yes()[0];
  /** 不是自己登记的，但来连过的。 */
  const others = () => door().guests.filter((one) => one.id !== CHAT && !APPS.some((app) => app.id === one.id));
  const about = (id: string) => {
    const one = guestOf(id);
    const now = apps()?.apps?.[id];
    if (now === "moved") return t("door.moved");
    if (one?.yes) return `${t(one.live ? "door.live" : "door.joined")}${t("guide.and")}${t("door.open", { count: one.on.length })}`;
    return t("door.none");
  };
  return (
    <>
      <Note>{t("door.intro")}</Note>
      <Group colors={pageColors()}>
        <If when={hasDoor()} else={<Line colors={pageColors()} title={t("door.noSystem")} />}>
          <Each of={APPS} key={(one) => one.id}>
            {(app) => {
              const now = () => apps()?.apps?.[app().id];
              const joined = () => now() === "here" && guestOf(app().id)?.yes === true;
              return (
                <Line colors={pageColors()} find={app().id === "claude" ? "ai.door" : undefined} icon={<Mark name={app().name} color={app().color} />} title={app().name} note={busy() === app().id ? t("door.working") : about(app().id)}>
                  <If when={joined()} else={<Button colors={pageColors()} title={t(now() === "moved" ? "door.again" : "door.join")} label={`${t(now() === "moved" ? "door.again" : "door.join")}，${app().name}`} onPress={() => void act(app().id, () => Door.join(app().id, true))} />}>
                    <Sure title={t("door.leave")} label={`${t("door.leave")}，${app().name}`} ask={t("door.leaveSure")} run={() => act(app().id, () => Door.join(app().id, false))} />
                  </If>
                </Line>
              );
            }}
          </Each>
          <Each of={others()} key={(one) => one.id}>
            {(one) => (
              <Line colors={pageColors()} icon={<Mark name={one().name} />} title={one().name} note={one().known ? about(one().id) : `${t("door.unknown")}${t("guide.and")}${about(one().id)}`}>
                <If when={!one().yes}><Button colors={pageColors()} title={t("ask.allow")} label={`${t("ask.allow")}，${one().name}`} onPress={() => void act(one().id, () => Door.admit(one().id, true))} /></If>
                <Sure title={t("door.leave")} label={`${t("door.leave")}，${one().name}`} ask={t("door.leaveSure")} run={() => act(one().id, () => Door.remove(one().id))} />
              </Line>
            )}
          </Each>
        </If>
        <If when={toolOf("atlas.chat")?.enabled}>
          <Line colors={pageColors()} icon={<Badge size={26} color={toolOf("atlas.chat")!} />} title={t("door.chat")} note={guestOf(CHAT)?.yes ? about(CHAT) : t("door.chatNote")}>
            <Toggle label={t("door.chat")} on={guestOf(CHAT)?.yes === true} onChange={(on) => act(CHAT, () => (on ? Door.admit(CHAT, true) : Door.remove(CHAT)))} />
          </Line>
        </If>
        <If when={hasDoor() ? apps()?.copy : undefined}>
          {(copy) => <Line colors={pageColors()} title={t("door.other")} note={t("door.otherNote")}><Copy text={copy()} /></Line>}
        </If>
      </Group>
      <If when={failed()}>{(why) => <Said>{t("door.failed", { reason: why() })}</Said>}</If>
      <If when={chosen()} else={<Empty colors={pageColors()} symbol="point.3.connected.trianglepath.dotted" title={t("door.empty")} note={t("door.emptyNote")} />}>
        <If when={yes().length > 1}>
          <Segments colors={pageColors()} label={t("door.whose")} value={chosen()!.id} options={yes().map((one) => ({ value: one.id, title: nameOf(one.id) }))} onChange={(id) => looking.set(id)} />
        </If>
        <Each of={[chosen()!]} key={(one) => one.id}>{(one) => <Allowed guest={one()} />}</Each>
      </If>
      <Sessions />
      <Log />
    </>
  );
}

function Copy(props: { text: string }) {
  const done = signal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(timer));
  return <Button colors={pageColors()} title={t(done() ? "door.copied" : "door.copy")} onPress={() => { void Clipboard.writeText(props.text); done.set(true); clearTimeout(timer); timer = setTimeout(() => done.set(false), 2000); }} />;
}

/** 一个 AI 能用什么、能直接用哪些文件夹。 */
function Allowed(props: { guest: Guest }) {
  const c = pageColors;
  const one = () => props.guest;
  const changed = () => one().changed.flatMap((key) => abilityOf(key)?.title ?? []);
  const setFolders = (folders: string[]) => void Door.setFolders(one().id, folders).then(loadDoor);
  const addFolder = async () => {
    const folder = await FileDialog.openFolder({ title: t("door.addFolder") });
    if (folder && !one().folders.includes(folder)) setFolders([...one().folders, folder]);
  };
  const usesFiles = () => abilityGroups().some((group) => group.all.some((it) => it.input.some((field) => field.type === "file" || field.type === "files")));
  return (
    <>
      <Part title={t("door.can", { name: nameOf(one().id) })} note={t(one().id === CHAT ? "door.privateChat" : "door.privateNote", { name: nameOf(one().id) })}>
        <If when={changed().length}><Said>{t("door.changed", { names: changed().join(t("guide.and")) })}</Said></If>
        <If when={abilityGroups().length} else={<Note>{t("door.nothing")}</Note>}>
          <Each of={abilityGroups()} key={(group) => group.id}>
            {(group) => (
              <View style={{ gap: 7 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <If when={group().tool} else={<Symbol name="point.topleft.down.to.point.bottomright.curvepath" size={14} color={c().sub} />}>{(tool) => <Badge size={20} color={tool()} />}</If>
                  <Text style={{ fontSize: 13, fontWeight: 600, color: c().text }}>{group().name}</Text>
                  <If when={group().tool && group().tool!.source !== "official"}><Text style={{ fontSize: 12, color: c().sub }}>{t("door.byOthers")}</Text></If>
                </View>
                <Group colors={c()}><Each of={group().all} key={(it) => it.id}>{(it) => <AbilityLine guest={one()} tool={group().id} one={it()} />}</Each></Group>
              </View>
            )}
          </Each>
        </If>
      </Part>
      <If when={usesFiles()}>
        <Part title={t("door.folders")} note={t("door.foldersNote")}>
          <Group colors={c()}>
            <Each of={one().folders} key={(folder) => folder}>
              {(folder) => <Line colors={c()} title={folder()}><Button colors={c()} title={t("launcher.remove")} label={`${t("launcher.remove")}，${folder()}`} onPress={() => setFolders(one().folders.filter((it) => it !== folder()))} /></Line>}
            </Each>
            <Line colors={c()} title={one().folders.length ? t("door.moreFolder") : t("door.noFolder")}><Button colors={c()} title={t("door.addFolder")} onPress={() => void addFolder()} /></Line>
          </Group>
        </Part>
      </If>
    </>
  );
}

/** 做了会怎样、给不给出私人内容、问不问。 */
export function effectText(one: Ability, quiet = false): string {
  const asks = one.effect === "read" ? "" : quiet ? t("door.quiet") : t("door.asksEach");
  return [t(`effect.${one.effect}`), one.private ? t("door.private") : "", asks].filter(Boolean).join(t("guide.and"));
}
function AbilityLine(props: { guest: Guest; tool: string; one: Ability }) {
  const c = pageColors;
  const key = () => `${props.tool}/${props.one.id}`;
  const open = signal(false);
  const changed = () => props.guest.changed.includes(key());
  const quiet = () => props.guest.quiet.includes(key());
  return (
    <>
      <Line colors={c()} title={props.one.title} note={changed() ? t("door.look") : effectText(props.one, quiet())}>
        <If when={quiet()}><Button colors={c()} title={t("door.askAgain")} label={`${t("door.askAgain")}，${props.one.title}`} onPress={() => void Door.askAgain(props.guest.id, key()).then(loadDoor)} /></If>
        <View role="button" accessibilityLabel={`${t("door.said")}，${props.one.title}`} accessibilityState={{ expanded: open() }} onPress={() => open.set(!open())} hoverStyle={{ backgroundColor: c().selected }} style={{ width: 24, height: 24, borderRadius: 7, alignItems: "center", justifyContent: "center" }}>
          <Symbol name={open() ? "chevron.up" : "chevron.down"} size={10} color={c().sub} />
        </View>
        <Toggle label={props.one.title} on={props.guest.on.includes(key())} onChange={(on) => Door.switch(props.guest.id, key(), on).then(loadDoor)} />
      </Line>
      <If when={open()}>
        <View style={{ paddingHorizontal: 14, paddingVertical: 10, gap: 6, borderBottomWidth: 1, borderColor: alpha(c().text, 0.1) }}>
          <Note>{t("door.saidNote", { name: props.one.name })}</Note>
          <Text style={{ fontSize: 12, lineHeight: 18, userSelect: "text", color: c().text }}>{props.one.describe}</Text>
          <Each of={props.one.input} key={(field) => field.id}>{(field) => <Text style={{ fontSize: 12, lineHeight: 18, userSelect: "text", color: c().sub }}>{`${field().id}: ${field().type}${field().options.length ? ` (${field().options.join(", ")})` : ""}${field().describe ? `. ${field().describe}` : ""}`}</Text>}</Each>
        </View>
      </If>
    </>
  );
}

const clock = (seconds: number) => {
  const at = new Date(seconds * 1000);
  const time = at.toLocaleTimeString(chinese() ? "zh-CN" : "en", { hour: "2-digit", minute: "2-digit" });
  return at.toDateString() === new Date().toDateString() ? time : `${at.getMonth() + 1}/${at.getDate()} ${time}`;
};

/** 做成过几步的会话，能存成“连着做”。只在内存里，断开半小时后就没了。 */
function Sessions() {
  const c = pageColors;
  const draft = signal<{ session: number; chain: Chain } | null>(null);
  const all = () => door().sessions.filter((one) => one.steps > 0);
  const begin = (one: { id: number; name: string }) => {
    const steps = (Door.steps(one.id) as unknown as Made[] | Promise<Made[]>);
    void Promise.resolve(steps).then((steps) => draft.set({ session: one.id, chain: { ...newChain(), steps: steps.map(asStep) } }));
  };
  return (
    <If when={all().length || draft()}>
      <Part title={t("door.done")} note={t("door.doneNote")}>
        <Group colors={c()}>
          <Each of={all()} key={(one) => one.id}>
            {(one) => <Line colors={c()} title={one().who === CHAT ? t("door.chat") : one().name} note={`${clock(one().began)}${t("guide.and")}${t("chains.steps", { count: one().steps })}`}><Button colors={c()} title={t("door.keep")} label={`${t("door.keep")}，${one().name}`} onPress={() => begin(one())} /></Line>}
          </Each>
        </Group>
        <If when={draft()}>{(now) => <Keep chain={now().chain} change={(chain) => draft.set({ ...now(), chain })} close={() => draft.set(null)} />}</If>
      </Part>
    </If>
  );
}
interface Made { tool: string; ability: string; input: Record<string, unknown>; from: Record<string, { step: number; at: (string | number)[] }> }
/** 做过的一步：对得上前面某一步给的，就连上；别的先写死，用户再改。 */
const asStep = ({ tool, ability, input, from }: Made): Step => ({
  kind: "ability", value: `${tool}/${ability}`, title: abilityOf(`${tool}/${ability}`)?.title ?? ability,
  input: Object.fromEntries(Object.entries(input).map(([id, value]): [string, From] => [id, from[id] ? { is: "step", ...from[id] } : { is: "fixed", value }])),
});

/** 挑几步、起名字，试成了才存。 */
function Keep(props: { chain: Chain; change: (chain: Chain) => void; close: () => void }) {
  const c = pageColors;
  const said = signal("");
  const busy = signal(false);
  const chained = () => props.chain.steps.some((step) => step.value.startsWith(`${CHAINS}/`));
  const go = async () => {
    if (busy() || !props.chain.steps.length) return;
    busy.set(true);
    said.set(t("door.trying"));
    const done = await play(props.chain);
    busy.set(false);
    if (!done.ok) return said.set(done.why || t("door.tryStopped"));
    saveChain(props.chain);
    props.close();
  };
  return (
    <Group colors={c()}>
      <Line colors={c()} title={t("chains.name")}>
        <Input autoFocus autoCorrect={false} accessibilityLabel={t("chains.name")} placeholder={t("chains.unnamed")} value={props.chain.name} onChange={({ value }) => props.change({ ...props.chain, name: value })} style={{ ...fieldStyle(c()), width: 220, placeholderColor: c().sub }} />
      </Line>
      <Steps steps={props.chain.steps} save={(steps) => props.change({ ...props.chain, steps })} />
      <View style={{ paddingHorizontal: 14, paddingVertical: 12, gap: 10 }}>
        <Note>{t(chained() ? "door.noNest" : "door.keepNote")}</Note>
        <If when={said()}>{(now) => <Said>{now()}</Said>}</If>
        <Buttons>
          <Button colors={c()} title={t("card.cancel")} onPress={props.close} />
          <If when={!chained() && props.chain.steps.length}><Button colors={c()} title={t("door.tryKeep")} onPress={() => void go()} /></If>
        </Buttons>
      </View>
    </Group>
  );
}

const FEW = 8;
function Log() {
  const c = pageColors;
  const open = signal(false);
  const rows = () => door().log.slice(0, open() ? undefined : FEW);
  return (
    <If when={door().log.length}>
      <Part title={t("door.recent")} note={t("door.recentNote")}>
        <Group colors={c()}>
          <Each of={rows()} key="index">
            {(row) => <Line colors={c()} title={abilityOf(`${row().tool}/${row().ability}`)?.title ?? row().ability} note={[clock(row().at), row().who === CHAT ? t("door.chat") : row().name, ownerName(row().tool)].join(t("guide.and"))}><Text style={{ fontSize: 12, color: c().sub }}>{t(row().ok ? "door.ok" : "door.notOk")}</Text></Line>}
          </Each>
        </Group>
        <Buttons>
          <If when={door().log.length > FEW}><Button colors={c()} title={t(open() ? "door.less" : "door.more")} onPress={() => open.set(!open())} /></If>
          <Sure title={t("ai.clear")} ask={t("ai.clearSure")} run={() => Door.clearLog().then(loadDoor)} />
        </Buttons>
      </Part>
    </If>
  );
}
