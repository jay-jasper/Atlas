// 连着做页：把几条命令、应用、网址排成一条。
import { Search } from "atlas-native";
import { computed, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { chainId, chains, deleteChain, newChain, saveChain } from "../chains";
import { globalKeys, hotkeyProblem, setHotkey } from "../hotkeys";
import { type Chain, movedTo, type Step } from "../prefs";
import { linkOf } from "../spot";
import { pageColors } from "../state";
import { t } from "../text";
import { commands } from "../tools";
import { Button, Choice, Empty, fieldStyle, Group, KeyField, Line, Pill } from "./parts";
import { Sure } from "./Pref";
import { Placed } from "./Launcher";

const WAITS = [1, 2, 3, 5, 10, 30, 60];
const waitTitle = (seconds: number) => t("chains.wait", { count: seconds });
const SYMBOL = { command: "command", open: "arrow.up.right", wait: "clock" } as const;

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
    save({ steps: [...props.chain.steps, step] });
    text.set("");
  };
  const found = computed((): Step[] => {
    const wanted = text().trim();
    if (!wanted) return [];
    const link = linkOf(wanted);
    if (link) return [{ kind: "open", value: link, title: link }];
    return Search.find(wanted, 30).flatMap((hit): Step[] => (hit.kind === "app" || hit.kind === "system" ? [{ kind: "open", value: hit.kind === "app" ? hit.path : hit.id, title: hit.title }] : commands().get(hit.id)?.tool.enabled ? [{ kind: "command", value: hit.id, title: hit.title }] : [])).slice(0, 6);
  });
  const missing = (step: Step) => step.kind === "command" && !commands().get(step.value)?.tool.enabled;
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
      <Each of={props.chain.steps} key="index">
        {(step, i) => (
          <Placed
            tool={commands().get(step().value)?.tool} icon={commands().get(step().value)?.icon} symbol={SYMBOL[step().kind]}
            title={`${i() + 1}. ${step().title}`} note={missing(step()) ? t("chains.missing") : undefined}
            at={i()} last={props.chain.steps.length - 1} move={(to) => save({ steps: movedTo(props.chain.steps, step(), to) })}
          >
            <Button colors={c()} title={t("launcher.remove")} label={t("chains.drop", { name: step().title })} onPress={() => save({ steps: props.chain.steps.filter((_, n) => n !== i()) })} />
          </Placed>
        )}
      </Each>
      <Line colors={c()} title={t("chains.add")}>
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
          <Placed tool={commands().get(step().value)?.tool} icon={commands().get(step().value)?.icon} symbol={SYMBOL[step().kind]} title={step().title} note={commands().get(step().value)?.tool.name} at={-1} last={-1} move={() => {}}>
            <Button colors={c()} title={t("chains.addThis")} label={`${t("chains.addThis")}，${step().title}`} onPress={() => add(step())} />
          </Placed>
        )}
      </Each>
    </Group>
  );
}
