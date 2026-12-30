// “AI”页的“接更多”：按花不花钱、出不出电脑分三组，点哪家，哪家的办法就在它下面打开。
import { Ai } from "atlas-native";
import { cleanup, type JSX, openUrl, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { ai, CHECKED, findNear, found, guess, keyOwner, type Link, loadAi, type Model, type Preset, PRESETS, presetName, presetOf, reason } from "../ai";
import { pageColors } from "../state";
import { t } from "../text";
import { alpha } from "../theme";
import { Mark, Note, Part, Said, show } from "./AiParts";
import { Button, Buttons, Choice, edge, fieldStyle, Group, Symbol } from "./parts";

/** 点开的那一家，和正在接的那一家。 */
const picked = signal<string | null>(null);
const joining = signal<string | null>(null);
const trouble = signal("");

const commandOf = (one: Preset) => found()?.commands.find((command) => command.kind === one.kind);
const nearOf = (one: Preset) => found()?.near.find((near) => near.preset === one.id);
const joinedOf = (one: Preset) => ai().links.find((link) => link.preset === one.id || (one.id === "openrouter-login" && link.preset === "openrouter") || (one.id === "claude" && link.preset === "console"));
/** 不用填、不用登录，点一下就能用。 */
const ready = (one: Preset) => !joinedOf(one) && ((one.way === "command" && !!commandOf(one) && commandOf(one)!.signed !== false) || (one.way === "near" && !!nearOf(one)?.models.length));

const pick = (ids: string[]) => ids.map((id) => presetOf(id)!);
const GROUPS = [
  { id: "plan", all: () => pick(["claude-code", "codex", "agy", "copilot", "grok", "opencode"]).filter((one) => CHECKED.includes(one.kind)).concat(pick(["chatgpt"])) },
  { id: "near", all: () => pick(["ollama", "lmstudio", "custom"]) },
  { id: "key", all: () => [...PRESETS.filter((one) => one.way === "key" && one.id !== "openrouter"), presetOf("openrouter-login")!] },
] as const;
const COLUMNS = 3;
const rowsOf = (all: Preset[]) => Array.from({ length: Math.ceil(all.length / COLUMNS) }, (_, i) => all.slice(i * COLUMNS, (i + 1) * COLUMNS));

async function run(preset: Preset, work: () => Promise<string | void>): Promise<void> {
  if (joining()) return;
  joining.set(preset.id);
  trouble.set("");
  try {
    const id = await work();
    await loadAi();
    if (id) {
      picked.set(null);
      show(id);
    }
  } catch (error) {
    const now = reason(error);
    if (now.why !== "stopped") {
      trouble.set(now.text);
      picked.set(preset.id === "console" ? "claude" : preset.id); // 说在它自己下面
    }
  }
  joining.set(null);
}
const start = (preset: Preset) => ({ kind: preset.kind, preset: preset.id, name: presetName(preset), base: preset.base ?? "" });
const use = (preset: Preset) => run(preset, () => Ai.save(null, { ...start(preset), ...(preset.way === "command" ? { how: commandOf(preset)?.how ?? "" } : guess(nearOf(preset)?.models ?? [])) } as never, ""));
/** 登录好了才知道有哪些模型，先存再补。 */
const withModels = async (id: string) => {
  await Ai.save(id, guess((await Ai.models(id).catch(() => [])) as unknown as Model[]) as never, null);
  return id;
};
const login = (preset: Preset) => run(preset, async () => withModels(await Ai.login(null, { ...start(preset), login: preset.id === "openrouter-login" ? "openrouter" : preset.kind } as never)));
const useConsole = (preset: Preset) => run(preset, async () => withModels(await Ai.save(null, start(preset) as never, "")));
const signIn = (preset: Preset) => run(preset, () => Ai.signIn(preset.kind));

/** 一家现在怎样，一句话。 */
function state(one: Preset): string {
  if (joinedOf(one)) return t("ai.at.joined");
  if (one.way === "custom") return t("ai.at.custom");
  if (one.way === "key") return t(one.id === "claude" ? "ai.at.claude" : "ai.at.key");
  if (one.way === "login") return t(one.id === "chatgpt" ? "ai.at.chatgpt" : "ai.at.openrouter");
  if (!found()) return t("ai.at.looking");
  if (one.way === "near") return nearOf(one)?.models.length ? t("ai.at.near", { count: nearOf(one)!.models.length }) : t(nearOf(one) ? "ai.at.empty" : "ai.at.closed");
  return !commandOf(one) ? t("ai.at.missing") : commandOf(one)!.signed === false ? t("ai.notSigned") : t("ai.at.ready");
}

function Tile(props: { preset: Preset }) {
  const one = () => props.preset;
  const open = () => picked() === one().id;
  const press = () => {
    const joined = joinedOf(one());
    trouble.set("");
    if (joined) return show(joined.id);
    if (ready(one())) return void use(one());
    picked.set(open() ? null : one().id);
  };
  return (
    <View role="button" accessibilityLabel={presetName(one())} accessibilityHint={state(one())} accessibilityState={{ expanded: open() }} onPress={press}
      hoverStyle={{ backgroundColor: open() ? pageColors().selected : alpha(pageColors().text, 0.07) }}
      style={{ flex: 1, height: 58, paddingHorizontal: 12, gap: 11, borderRadius: 14, flexDirection: "row", alignItems: "center", backgroundColor: open() ? pageColors().selected : pageColors().water, boxShadow: edge() }}>
      <Mark name={one().id === "custom" ? "+" : presetName(one())} color={one().color} size={32} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ fontSize: 13, fontWeight: 500, numberOfLines: 1, color: pageColors().text }}>{one().id === "chatgpt" ? t("ai.chatgpt") : presetName(one())}</Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <If when={ready(one())}><View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: "#30A46C" }} /></If>
          <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: ready(one()) ? pageColors().text : pageColors().sub }}>{state(one())}</Text>
        </View>
      </View>
      <If when={joinedOf(one())}><Symbol name="checkmark.circle.fill" size={14} color="#30A46C" or="✓" /></If>
    </View>
  );
}

/** 没有默认焦点，也不替用户点开哪一家；找到能直接用的，在最上面说一声。 */
export function Connect(props: { first: boolean }) {
  void findNear().catch((error: unknown) => console.warn(String(error)));
  cleanup(() => { picked.set(null); trouble.set(""); });
  const best = () => GROUPS[0].all().concat(GROUPS[1].all()).find(ready);
  return (
    <>
      <If when={props.first ? best() : undefined}>
        {(one) => (
          <Group colors={pageColors()}>
            <View style={{ padding: 18, gap: 16, flexDirection: "row", alignItems: "center" }}>
              <Mark name={presetName(one())} color={one().color} size={46} />
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={{ fontSize: 16, fontWeight: 600, color: pageColors().text }}>{t("ai.best", { name: presetName(one()) })}</Text>
                <Note>{t(one().way === "near" ? "ai.bestNear" : commandOf(one())?.how === "plan" ? "ai.bestPlan" : "ai.bestOwn")}</Note>
              </View>
              <Button colors={pageColors()} primary title={t("ai.use")} label={`${t("ai.use")}，${presetName(one())}`} onPress={() => void use(one())} />
            </View>
          </Group>
        )}
      </If>
      <Each of={[...GROUPS]} key={(group) => group.id}>
        {(group) => (
          <Part title={t(`ai.group.${group().id}`)} note={t(`ai.group.${group().id}Note`)}>
            <Each of={rowsOf(group().all())} key="index">
              {(row) => (
                <>
                  <View style={{ flexDirection: "row", gap: 10 }}>
                    <Each of={row()} key={(one) => one.id}>{(one) => <Tile preset={one()} />}</Each>
                    <Each of={Array.from({ length: COLUMNS - row().length }, (_, i) => i)} key={(i) => i}>{() => <View style={{ flex: 1 }} />}</Each>
                  </View>
                  <Each of={row().filter((one) => one.id === picked())} key={(one) => one.id}>
                    {(one) => <Group colors={pageColors()}><View style={{ padding: 16, gap: 12 }}><Way preset={one()} /></View></Group>}
                  </Each>
                </>
              )}
            </Each>
          </Part>
        )}
      </Each>
    </>
  );
}

/** 点开一家以后：说清楚要做什么，给该点的那个按钮。 */
function Way(props: { preset: Preset }) {
  const { preset } = props;
  const byKey = signal(false);
  const again = () => <Button colors={pageColors()} title={t("ai.look")} onPress={() => void findNear()} />;
  const how = (page: string) => <Button colors={pageColors()} title={t("ai.how")} onPress={() => openUrl(page)} />;
  const Row = (row: { note: string; children?: JSX.Element }) => (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
      <View style={{ flex: 1 }}><Note>{row.note}</Note></View>
      <Buttons>{row.children}</Buttons>
    </View>
  );
  const ant = presetOf("console")!;
  return (
    <>
      <If when={trouble()}>{(text) => <Said>{text()}</Said>}</If>
      <If when={preset.way === "command" && !commandOf(preset)}><Row note={t("ai.doInstall", { name: preset.name })}>{how(preset.page!)}{again()}</Row></If>
      <If when={preset.way === "command" && commandOf(preset)?.signed === false}>
        <Row note={t("ai.doSignIn")}>{again()}<Button colors={pageColors()} primary title={t("ai.terminal")} onPress={() => void signIn(preset)} /></Row>
      </If>
      <If when={preset.way === "near"}><Row note={t("ai.doNear", { name: preset.name })}>{how(preset.page!)}{again()}</Row></If>
      <If when={preset.way === "login" && !byKey()}>
        <Row note={joining() === preset.id ? t("ai.waiting") : t(preset.id === "chatgpt" ? "ai.chatgptNote" : "ai.openrouterWhat")}>
          <If when={joining() === preset.id} else={
            <>
              <If when={preset.id === "openrouter-login"}><Button colors={pageColors()} title={t("ai.byKey")} onPress={() => byKey.set(true)} /></If>
              <Button colors={pageColors()} primary title={t(preset.id === "chatgpt" ? "ai.withChatgpt" : "ai.signIn")} onPress={() => void login(preset)} />
            </>
          }>
            <Button colors={pageColors()} title={t("ai.cancel")} onPress={() => Ai.giveUp()} />
          </If>
        </Row>
      </If>
      <If when={preset.way === "key" || preset.way === "custom" || byKey()}>
        <KeyForm preset={byKey() ? presetOf("openrouter")! : preset} done={(id) => { picked.set(null); show(id); }} />
      </If>
      <If when={preset.id === "claude"}>
        <View style={{ height: 1, backgroundColor: alpha(pageColors().text, 0.1) }} />
        <Row note={t(commandOf(ant) ? "ai.consoleNote" : "ai.consoleGet")}>
          <If when={commandOf(ant)} else={<>{how(ant.page!)}{again()}</>}>
            <If when={commandOf(ant)?.signed} else={<>{again()}<Button colors={pageColors()} title={t("ai.terminal")} onPress={() => void signIn(ant)} /></>}>
              <Button colors={pageColors()} title={t("ai.withConsole")} onPress={() => void useConsole(ant)} />
            </If>
          </If>
        </Row>
      </If>
    </>
  );
}

/** 填密钥。先取一次模型列表，取到了才存；取不到的，用户说“照样存”才存。 */
export function KeyForm(props: { preset: Preset; link?: Link; done: (id: string) => void }) {
  const { preset, link } = props;
  const custom = preset.way === "custom";
  const secret = signal("");
  const base = signal(link?.base ?? preset.base ?? "");
  const name = link?.name ?? "";
  const like = signal(link?.kind ?? preset.kind);
  const problem = signal<{ why: string; text: string } | null>(null);
  const busy = signal(false);
  const focused = signal("");
  cleanup(() => busy() && Ai.giveUp());
  const wanted = () => ({ kind: like(), preset: preset.id, name: name || (custom ? /^https?:\/\/([^/:]+)/i.exec(base().trim())?.[1] : "") || presetName(preset), base: base().trim() });
  const keep = async (models: Model[]) => {
    const id = await Ai.save(link?.id ?? null, { ...wanted(), ...(link ? {} : guess(models)) } as never, secret());
    secret.set("");
    await loadAi();
    props.done(id);
  };
  const check = async () => {
    if (busy() || (!custom && !secret().trim())) return;
    const owner = custom ? undefined : keyOwner(secret());
    if (owner && owner.id !== preset.id) return void problem.set({ why: "wrong", text: t("ai.wrongKey", { name: presetName(owner) }) });
    busy.set(true);
    problem.set(null);
    try {
      await keep((await Ai.tryKey(wanted() as never, secret())) as unknown as Model[]);
    } catch (error) {
      problem.set(reason(error));
    }
    busy.set(false);
  };
  const field = (id: string) => ({ ...fieldStyle(pageColors(), focused() === id), height: 32, borderRadius: 8, flex: 1, placeholderColor: pageColors().sub });
  const focus = (id: string) => ({ onFocus: () => focused.set(id), onBlur: () => focused.set("") });
  return (
    <View style={{ gap: 11 }}>
      <If when={custom}>
        <View style={{ flexDirection: "row", gap: 9, alignItems: "center" }}>
          <Input autoCorrect={false} accessibilityLabel={t("ai.address")} placeholder="https://api.example.com/v1" value={base()} onChange={({ value }) => base.set(value)} {...focus("base")} style={field("base")} />
          <Choice colors={pageColors()} label={t("ai.like")} value={like()} options={[{ value: "openai", title: t("ai.likeOpenai") }, { value: "anthropic", title: t("ai.likeClaude") }]} onChange={(next) => like.set(next)} />
        </View>
      </If>
      <View style={{ flexDirection: "row", gap: 9, alignItems: "center" }}>
        <Input masked autoCorrect={false} accessibilityLabel={t("ai.key")} placeholder={t(custom ? "ai.keyMaybe" : "ai.keyHint", { name: presetName(preset) })} value={secret()} onChange={({ value }) => { secret.set(value); problem.set(null); }} onSubmit={() => void check()} {...focus("key")} style={field("key")} />
        <If when={busy()} else={
          <>
            {/* 有的服务没有模型列表：密钥没被拒绝就让用户照样存 */}
            <If when={problem() && ["model", "other"].includes(problem()!.why)}><Button colors={pageColors()} title={t("ai.anyway")} onPress={() => void keep([])} /></If>
            <Button colors={pageColors()} primary title={t("ai.connect")} onPress={() => void check()} />
          </>
        }>
          <Button colors={pageColors()} title={t("ai.cancel")} onPress={() => Ai.giveUp()} />
        </If>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
        <View style={{ flex: 1 }}>
          <If when={problem()} else={<Note>{t(busy() ? "ai.checking" : custom ? "ai.customNote" : "ai.keyNote")}</Note>}>{(now) => <Said>{now().text}</Said>}</If>
        </View>
        <If when={preset.page}>{(page) => <Button colors={pageColors()} title={t("ai.getKey")} onPress={() => openUrl(page())} />}</If>
      </View>
    </View>
  );
}
