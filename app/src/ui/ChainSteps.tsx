// “连着做”的几步怎么填：每一格从哪来。编辑页和“存成连着做”共用。
import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { FileDialog } from "nsh/desktop";
import { abilityOf, type Field, ownerName } from "../abilities";
import { ai, linkOf } from "../ai";
import { fieldsOf, isFile, rearranged } from "../chains";
import { type From, movedTo, type Step } from "../prefs";
import { pageColors } from "../state";
import { t } from "../text";
import { commands, toolOf } from "../tools";
import { Placed } from "./Launcher";
import { Button, Choice, fieldStyle, Line, Toggle } from "./parts";

const SYMBOL = { command: "command", open: "arrow.up.right", wait: "clock", ability: "wand.and.stars", ai: "sparkles" } as const;
export const symbolOf = (step: Step) => SYMBOL[step.kind];
/** 这一步是哪个工具的。 */
export const toolFor = (step: Step) => (step.kind === "ability" ? toolOf(step.value.split("/")[0]!) : commands().get(step.value)?.tool);
export const isMissing = (step: Step) => (step.kind === "command" && !commands().get(step.value)?.tool.enabled) || (step.kind === "ability" && !abilityOf(step.value));

/** 写死的那一格，按样子给控件。问用户时也用它。 */
export function Value(props: { field: Field; value: unknown; label?: string; focus?: boolean; onChange: (value: unknown) => void }) {
  const c = pageColors;
  const field = props.field;
  const label = props.label ?? field.title;
  if (field.type === "switch") return <Toggle label={label} on={props.value === true} onChange={props.onChange} />;
  if (field.type === "choice") return <Choice colors={c()} label={label} value={String(props.value ?? field.default ?? field.options[0])} options={field.options.map((value) => ({ value, title: value }))} onChange={props.onChange} />;
  if (isFile(field)) {
    const all = () => (Array.isArray(props.value) ? props.value : props.value ? [props.value] : []) as string[];
    const pick = async () => {
      const found = field.type === "files" ? await FileDialog.openFiles({ title: field.title }) : await FileDialog.openFile({ title: field.title });
      if (found?.length) props.onChange(found);
    };
    return (
      <>
        <Text style={{ maxWidth: 240, fontSize: 12, numberOfLines: 1, color: c().sub }}>{all().map((path) => path.split("/").at(-1)).join(t("guide.and"))}</Text>
        <Button colors={c()} title={t("chains.pickFile")} label={`${t("chains.pickFile")}，${label}`} onPress={() => void pick()} />
      </>
    );
  }
  const text = signal(field.type === "list" ? ((props.value as string[] | undefined) ?? []).join(", ") : String(props.value ?? ""));
  const keep = (now: string) => {
    text.set(now);
    if (field.type === "number") return void (now.trim() !== "" && Number.isFinite(Number(now)) && props.onChange(Number(now)));
    props.onChange(field.type === "list" ? now.split(/[,，]/).map((one) => one.trim()).filter(Boolean) : now);
  };
  return <Input autoFocus={props.focus} autoCorrect={false} accessibilityLabel={label} value={text()} onChange={({ value }) => keep(value)} style={{ ...fieldStyle(c()), width: field.type === "number" ? 90 : 240 }} />;
}
/** 换成写死的时候先填什么。 */
const blank = (field: Field): unknown => field.default ?? (field.type === "switch" ? false : field.type === "choice" ? field.options[0] : field.type === "files" || field.type === "list" ? [] : field.type === "number" ? 0 : "");

const NONE = "none";
const keyOf = (from: From | undefined) => (!from ? NONE : from.is === "step" ? `step ${from.step} ${JSON.stringify(from.at)}` : from.is);
/** 一格能从哪来。 */
function sources(steps: Step[], i: number, field: Field, now: From | undefined): { value: string; title: string; from?: From }[] {
  const before = steps.slice(0, i).flatMap((step, n): From[] => {
    if (step.kind === "ai") return isFile(field) ? [] : [{ is: "step", step: n, at: [] }];
    if (step.kind !== "ability") return [];
    return [...Object.keys(abilityOf(step.value)?.output ?? {}).map((key): From => ({ is: "step", step: n, at: [key] })), ...(isFile(field) ? [] : [{ is: "step", step: n, at: [] } as From])];
  });
  if (now?.is === "step" && !before.some((one) => keyOf(one) === keyOf(now))) before.push(now);
  return [
    ...(field.optional ? [{ value: NONE, title: t("chains.from.none") }] : []),
    { value: "fixed", title: t("chains.from.fixed"), from: { is: "fixed", value: blank(field) } },
    { value: "ask", title: t("chains.from.ask"), from: { is: "ask" } },
    isFile(field) ? { value: "files", title: t("chains.from.files"), from: { is: "files" } } : { value: "text", title: t("chains.from.text"), from: { is: "text" } },
    ...before.map((from) => ({ value: keyOf(from), title: from.is === "step" && from.at.length ? t("chains.from.step", { step: from.step + 1, what: from.at.join(" / ") }) : t("chains.from.whole", { step: from.is === "step" ? from.step + 1 : 0 }), from })),
  ];
}

/** 一步下面的几格。 */
function Fields(props: { steps: Step[]; at: number; save: (step: Step) => void }) {
  const c = pageColors;
  const step = () => props.steps[props.at]!;
  const set = (id: string, from: From | undefined) => {
    const { [id]: _, ...rest } = step().input ?? {};
    props.save({ ...step(), input: from ? { ...rest, [id]: from } : rest });
  };
  return (
    <View style={{ paddingLeft: 34 }}>
      <If when={step().kind === "ai"}>
        <Line colors={c()} title={t("chains.aiWant")} note={t("chains.aiTo", { name: linkOf(ai().main)?.name ?? t("ai.nothing") })}>
          <Input autoCorrect={false} accessibilityLabel={t("chains.aiWant")} placeholder={t("chains.aiHint")} value={step().value} onChange={({ value }) => props.save({ ...step(), value, title: value.trim() || t("chains.ai") })} style={{ ...fieldStyle(c()), width: 320, placeholderColor: c().sub }} />
        </Line>
      </If>
      <Each of={fieldsOf(step())} key={(field) => field.id}>
        {(field) => {
          const from = () => step().input?.[field().id];
          const all = () => sources(props.steps, props.at, field(), from());
          return (
            <Line colors={c()} title={field().title}>
              <If when={from()?.is === "fixed"}><Value field={field()} label={`${t("chains.from.fixed")}，${field().title}`} value={(from() as { value: unknown }).value} onChange={(value) => set(field().id, { is: "fixed", value })} /></If>
              <Choice colors={c()} label={t("chains.from", { name: `${props.at + 1}. ${field().title}` })} value={keyOf(from())} options={all().map(({ value, title }) => ({ value, title }))} onChange={(next) => set(field().id, all().find((one) => one.value === next)?.from)} />
            </Line>
          );
        }}
      </Each>
    </View>
  );
}

/** 一排步骤，能换顺序、拿掉、填每一格。 */
export function Steps(props: { steps: Step[]; save: (steps: Step[]) => void }) {
  const c = pageColors;
  const order = () => props.steps.map((_, i) => i);
  const note = (step: Step) => {
    if (isMissing(step)) return t("chains.missing");
    if (step.kind !== "ability") return undefined;
    const effect = abilityOf(step.value)!.effect;
    return `${ownerName(step.value.split("/")[0]!)}${effect === "change" || effect === "send" ? `${t("guide.and")}${t(`effect.${effect}`)}` : ""}`;
  };
  return (
    <Each of={props.steps} key="index">
      {(step, i) => (
        <>
          <Placed
            tool={toolFor(step())} icon={step().kind === "command" ? commands().get(step().value)?.icon : undefined} symbol={symbolOf(step())}
            title={`${i() + 1}. ${step().title}`} note={note(step())}
            at={i()} last={props.steps.length - 1} move={(to) => props.save(rearranged(props.steps, movedTo(order(), i(), to)))}
          >
            <Button colors={c()} title={t("launcher.remove")} label={t("chains.drop", { name: step().title })} onPress={() => props.save(rearranged(props.steps, order().filter((n) => n !== i())))} />
          </Placed>
          <If when={fieldsOf(step()).length}><Fields steps={props.steps} at={i()} save={(next) => props.save(props.steps.map((one, n) => (n === i() ? next : one)))} /></If>
        </>
      )}
    </Each>
  );
}
