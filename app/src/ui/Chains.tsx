// 连着做页：把几条命令、应用、网址排成一条。
import { Search } from "atlas-native";
import { computed, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { abilityGroups, CHAINS } from "../abilities";
import { ai } from "../ai";
import { chainId, chains, deleteChain, effectOf, firstInput, newChain, saveChain, whyNotAi } from "../chains";
import { globalKeys, hotkeyProblem, setHotkey } from "../hotkeys";
import { type Chain, type Step } from "../prefs";
import { linkOf } from "../spot";
import { pageColors } from "../state";
import { t } from "../text";
import { commands } from "../tools";
import { Button, Choice, Empty, fieldStyle, Group, KeyField, Line, Pill } from "./parts";
import { Sure } from "./Pref";
import { Steps, symbolOf, toolFor } from "./ChainSteps";
import { Placed } from "./Launcher";

const WAITS = [1, 2, 3, 5, 10, 30, 60];
const waitTitle = (seconds: number) => t("chains.wait", { count: seconds });
/** 搜的时候最多列几项能力。 */
const MOST_ABILITIES = 6;

export function Chains(props: { run: (id: string) => void }) {
  return (
    <>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Text style={{ flex: 1, fontSize: 13, lineHeight: 19, color: pageColors().sub }}>{t("chains.note")}</Text>
        <Pill colors={pageColors()} strong title={t("chains.new")} onPress={() => saveChain(newChain())} />
      </View>
      <Each of={chains()} key={(one) => one.id}>{(chain) => <One chain={chain()} run={props.run} />}</Each>
      <If when={!chains().length}><Empty colors={pageColors()} symbol="point.topleft.down.to.point.bottomright.curvepath" title={t("chains.none")} note={t("chains.example")} /></If>
    </>
  );
}

function One(props: { chain: Chain; run: (id: string) => void }) {
  const c = pageColors;
  const text = signal("");
  const bare = signal(false);
  const id = () => chainId(props.chain);
  const name = () => props.chain.name || t("chains.unnamed");
  const save = (next: Partial<Chain>) => saveChain({ ...props.chain, ...next });
  const add = (step: Step) => {
    save({ steps: [...props.chain.steps, firstInput(step)] });
    text.set("");
  };
  const found = computed((): Step[] => {
    const wanted = text().trim();
    if (!wanted) return [];
    const link = linkOf(wanted);
    if (link) return [{ kind: "open", value: link, title: link }];
    const words = wanted.toLowerCase().split(/\s+/);
    const can = abilityGroups().filter((group) => group.id !== CHAINS).flatMap((group) => group.all.filter((one) => words.every((word) => `${one.title} ${group.name}`.toLowerCase().includes(word))).map((one): Step => ({ kind: "ability", value: `${group.id}/${one.id}`, title: one.title })));
    return [...can.slice(0, MOST_ABILITIES), ...Search.find(wanted, 30).flatMap((hit): Step[] => (hit.kind === "app" || hit.kind === "system" ? [{ kind: "open", value: hit.kind === "app" ? hit.path : hit.id, title: hit.title }] : commands().get(hit.id)?.tool.enabled ? [{ kind: "command", value: hit.id, title: hit.title }] : [])).slice(0, 6)];
  });
  /** 要说清楚的：会改东西、会发出去；不能给 AI 的为什么。 */
  const warns = () => { const effect = effectOf(props.chain); return props.chain.steps.some((step) => step.kind === "ability" || step.kind === "ai") && (effect === "change" || effect === "send") ? t(`chains.warn.${effect}`) : undefined; };
  return (
    <Group colors={c()}>
      <Line colors={c()} title={t("chains.name")} note={bare() ? t("hotkey.bare") : hotkeyProblem(id())}>
        <Input
          autoCorrect={false}
          accessibilityLabel={t("chains.name")}
          placeholder={t("chains.unnamed")}
          value={props.chain.name}
          onChange={({ value }) => save({ name: value })}
          style={{ ...fieldStyle(c()), width: 180, placeholderColor: c().sub }}
        />
        <KeyField colors={c()} label={t("card.hotkey", { name: name() })} value={props.chain.hotkey ?? ""} onChange={(keys) => { bare.set(Boolean(keys) && !globalKeys(keys)); if (!bare()) setHotkey(id(), keys); }} />
        <Button colors={c()} title={t("chains.try")} label={`${t("chains.try")}，${name()}`} onPress={() => props.run(id())} />
        <Sure title={t("chains.delete")} label={`${t("chains.delete")}，${name()}`} ask={t("chains.sure")} run={() => deleteChain(props.chain.id)} />
      </Line>
      <Steps steps={props.chain.steps} save={(steps) => save({ steps })} />
      <Line colors={c()} title={t("chains.add")} note={warns()}>
        <If when={ai().links.length}><Button colors={c()} title={t("chains.ai")} onPress={() => add({ kind: "ai", value: "", title: t("chains.ai") })} /></If>
        <Choice colors={c()} label={t("chains.addWait")} value="" options={[{ value: "", title: t("chains.addWait") }, ...WAITS.map((n) => ({ value: String(n), title: waitTitle(n) }))]} onChange={(n) => n && add({ kind: "wait", value: n, title: waitTitle(Number(n)) })} />
        <Input
          autoCorrect={false}
          autoCapitalize="none"
          accessibilityLabel={t("chains.find")}
          placeholder={t("chains.find")}
          value={text()}
          onChange={({ value }) => text.set(value)}
          onSubmit={() => found()[0] && add(found()[0]!)}
          style={{ ...fieldStyle(c()), width: 240, placeholderColor: c().sub }}
        />
      </Line>
      <Each of={found()} key={(step) => `${step.kind} ${step.value}`}>
        {(step) => (
          <Placed tool={toolFor(step())} icon={step().kind === "command" ? commands().get(step().value)?.icon : undefined} symbol={symbolOf(step())} title={step().title} note={toolFor(step())?.name} at={-1} last={-1} move={() => {}}>
            <Button colors={c()} title={t("chains.addThis")} label={`${t("chains.addThis")}，${step().title}`} onPress={() => add(step())} />
          </Placed>
        )}
      </Each>
      <If when={props.chain.steps.length}>
        <Line colors={c()} title={t("chains.tell")} note={t(`chains.tell.${whyNotAi(props.chain) ?? "note"}`)}>
          <If when={!whyNotAi(props.chain)}>
            <Input autoCorrect={false} accessibilityLabel={t("chains.tell")} placeholder={t("chains.tellHint")} value={props.chain.tell ?? ""} onChange={({ value }) => save({ tell: value.slice(0, 600) || undefined })} style={{ ...fieldStyle(c()), width: 300, placeholderColor: c().sub }} />
          </If>
        </Line>
      </If>
    </Group>
  );
}
