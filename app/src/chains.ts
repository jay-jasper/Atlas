// 连着做：几条命令、应用、网址、工具的能力排成一条，搜得到，也能配一个快捷键。只管一步接一步；要看条件的用“自动化”工具。
import { Shell } from "atlas-native";
import { openUrl } from "nsh";
import { type Ability, abilityOf, type Effect, type Field } from "./abilities";
import { type Chain, type From, pref, setPref, type Step } from "./prefs";
import { linkOf } from "./spot";
import { t } from "./text";

const HEAD = "chain:";
/** 两步之间歇一下，前一步打开的窗口才来得及到最前面。 */
const GAP_MS = 350;
const LONGEST = 600;
export const chains = () => pref("chains");
export const chainOf = (id: string) => chains().find((one) => HEAD + one.id === id);
export const chainId = (chain: Chain) => HEAD + chain.id;
export const chainNames = () => chains().filter((one) => one.steps.length).map((one) => ({ id: chainId(one), title: one.name || t("chains.unnamed"), alias: "", names: [] as string[], keywords: [t("main.chains")], tool: "" }));

export const newChain = (): Chain => ({ id: Date.now().toString(36), name: "", steps: [] });
export const saveChain = (next: Chain) => setPref("chains", chains().some((one) => one.id === next.id) ? chains().map((one) => (one.id === next.id ? next : one)) : [...chains(), next]);
export const deleteChain = (id: string) => setPref("chains", chains().filter((one) => one.id !== id));
export const setChainKey = (id: string, hotkey: string) => setPref("chains", chains().map(({ hotkey: _, ...one }) => (HEAD + one.id === id ? { ...one, ...(hotkey && { hotkey }) } : chains().find((old) => old.id === one.id)!)));

// ---- 参数 ----

/** AI 那一步收的只有一样：前面的文字。 */
const aiField = (): Field => ({ id: "text", title: t("chains.aiText"), type: "text", describe: "", optional: true, options: [] });
/** 这一步要填什么。 */
export const fieldsOf = (step: Step): Field[] => (step.kind === "ability" ? (abilityOf(step.value)?.input ?? []) : step.kind === "ai" ? [aiField()] : []);
export const isFile = (field: Field) => field.type === "file" || field.type === "files";
/** 刚加上时怎么填：必须给的先当作每次问，能省的就不写。 */
export const firstInput = (step: Step): Step => ({ ...step, input: Object.fromEntries(fieldsOf(step).filter((one) => !one.optional).map((one) => [one.id, { is: "ask" } as From])) });

/** 换顺序、拿掉几步以后，指着前面某一步的跟着改；指的那步没了或跑到后面去了，改成每次问。`order` 是新的一排在旧的里是第几个。 */
export function rearranged(steps: Step[], order: number[]): Step[] {
  return order.map((old, now) => {
    const { input, ...step } = steps[old]!;
    if (!input) return step;
    const moved = (from: From): From => {
      if (from.is !== "step") return from;
      const at = order.indexOf(from.step);
      return at >= 0 && at < now ? { ...from, step: at } : { is: "ask" };
    };
    return { ...step, input: Object.fromEntries(Object.entries(input).map(([key, from]) => [key, moved(from)])) };
  });
}

/** 开始以前要有的：问用户的，和选中的文字、文件。`key` 也是交给 AI 时参数的名字。 */
export interface Need { key: string; from: "ask" | "text" | "files"; field: Field; step: number }
export function needsOf(chain: Chain): Need[] {
  const all = chain.steps.flatMap((step, i) =>
    fieldsOf(step).flatMap((field): Need[] => {
      const from = step.input?.[field.id];
      if (from?.is === "ask") return [{ key: `step${i + 1}_${field.id}`, from: "ask", field, step: i }];
      return from?.is === "text" || from?.is === "files" ? [{ key: from.is, from: from.is, field, step: i }] : [];
    }),
  );
  // 选中的文字几步都要，只算一样
  return all.filter((one, i) => one.from === "ask" || all.findIndex((other) => other.key === one.key) === i);
}

const HEAVY: Effect[] = ["read", "add", "change", "send"];
/** 里面最重的一步会怎样。命令和打开应用不知道会做什么，当作会改东西。 */
export function effectOf(chain: Chain): Effect {
  const all = chain.steps.map((step): Effect => (step.kind === "ability" ? (abilityOf(step.value)?.effect ?? "change") : step.kind === "wait" ? "read" : step.kind === "ai" ? "send" : "change"));
  return all.reduce((most, one) => (HEAVY.indexOf(one) > HEAVY.indexOf(most) ? one : most), "read" as Effect);
}
/** 为什么不能交给 AI；能就是空的。 */
export function whyNotAi(chain: Chain): "ai" | "missing" | "file" | "empty" | undefined {
  if (!chain.steps.length) return "empty";
  if (chain.steps.some((step) => step.kind === "ai")) return "ai"; // AI 套 AI，花的是用户的额度
  if (chain.steps.some((step) => step.kind === "ability" && !abilityOf(step.value))) return "missing";
  // 哪个文件要当面看得到：绕一道别的步骤，就查不了它在不在能用的文件夹里
  return chain.steps.some((step) => fieldsOf(step).some((field) => isFile(field) && ["step", "text"].includes(step.input?.[field.id]?.is ?? ""))) ? "file" : undefined;
}
/** 交给 AI 时的样子；用户没写说明的、不能给的就没有。 */
export function chainAbility(chain: Chain): Ability | undefined {
  const tell = chain.tell?.trim();
  if (!tell || whyNotAi(chain)) return undefined;
  const id = `run-${chain.id}`;
  return {
    id, title: chain.name || t("chains.unnamed"), name: `chains_${id.replaceAll("-", "_")}`, describe: tell, effect: effectOf(chain),
    private: chain.steps.some((step) => step.kind === "ability" && abilityOf(step.value)?.private === true),
    input: needsOf(chain).map(({ key, from, field }) => ({ ...field, id: key, ...(from === "text" && { type: "text" as const, optional: false, options: [], default: undefined, title: t("chains.from.text") }), ...(from === "files" && { type: "files" as const, optional: false, options: [], default: undefined, title: t("chains.from.files") }) })),
    output: { result: "text" },
  };
}
export const chainByAbility = (id: string) => chains().find((one) => `run-${one.id}` === id);
/** 写成清单里能力的样子，交给 `door.rs`。 */
export const nativeAbility = (one: Ability) => ({
  id: one.id, title: one.title, describe: one.describe.slice(0, 600), effect: one.effect, private: one.private, output: one.output,
  input: Object.fromEntries(one.input.map((field) => [field.id, { type: field.type, title: field.title, describe: field.describe, optional: field.optional, ...(field.options.length && { options: field.options }) }])),
});

// ---- 做 ----

export interface Does {
  /** 运行一条命令，用不了是 `false`。 */
  command: (id: string) => boolean;
  /** 等它回话，最多几秒。 */
  settled: (id: string) => Promise<void>;
  /** 叫一项能力，等它的结果。 */
  ability?: (key: string, input: Record<string, unknown>) => Promise<unknown>;
  /** 问用户默认的那家 AI。 */
  ai?: (text: string) => Promise<string>;
  /** 把要的几样凑齐；用户不填了是 `null`。 */
  gather?: (chain: Chain, needs: Need[]) => Promise<Record<string, unknown> | null>;
  say: (text: string, failed?: boolean) => void;
}
/** `value` 是最后一个有结果的那步给的。 */
export type Ran = { ok: true; value: unknown } | { ok: false; why: string };
const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
let running: symbol | null = null;
export const isRunning = () => running !== null;
export const stopChain = () => void (running = null);
/** 从头做到尾；一步不行就停在那，说清楚是第几步。同时只跑一条，再按一次是重来。`given` 是已经凑好的。 */
export async function runChain(chain: Chain, does: Does, given?: Record<string, unknown>): Promise<Ran> {
  const mine = (running = Symbol());
  const stopped = (why: string): Ran => {
    if (running === mine) running = null;
    if (why) does.say(why, true);
    return { ok: false, why };
  };
  const needs = needsOf(chain);
  const have = given ?? (needs.length ? await does.gather?.(chain, needs) : {});
  if (running !== mine || !have) return stopped("");
  /** 每一步给了什么。 */
  const got: unknown[] = [];
  let last: unknown = null;
  for (const [i, step] of chain.steps.entries()) {
    if (running !== mine) return stopped("");
    try {
      const made = await take(step, does, () => filled(step, i, have, got));
      if (made === GONE) return stopped(t("chains.stopped", { step: i + 1, name: step.title }));
      got[i] = made;
      if (made !== undefined) last = made;
    } catch (error) {
      if (running !== mine) return stopped("");
      return stopped(t("chains.failed", { step: i + 1, name: step.title, reason: plainReason(error) }));
    }
    if (i < chain.steps.length - 1 && (step.kind === "command" || step.kind === "open")) await pause(GAP_MS);
  }
  if (running !== mine) return stopped("");
  running = null;
  return { ok: true, value: last };
}
/** `App.tsx` 给的那一套；没给以前什么都做不了。 */
let equipped: Does | undefined;
export const equip = (does: Does) => void (equipped = does);
export const play = (chain: Chain, given?: Record<string, unknown>): Promise<Ran> => (equipped ? runChain(chain, equipped, given) : Promise.resolve({ ok: false, why: "" }));

/** 原生那边的错误前面带着种类，给人看时去掉。 */
const plainReason = (error: unknown) => {
  const said = String((error as Error)?.message ?? error).replace(/^Error: /, "");
  return said === "gone:ability" ? t("chains.missing") : said.replace(/^(ai:[a-z]+|failed):/, "");
};

/** 前面某一步给的里面的一处。 */
const inside = (value: unknown, at: (string | number)[]): unknown => at.reduce((now: unknown, key) => (now as Record<string | number, unknown> | null | undefined)?.[key], value);
/** 换成这一格要的样子：要字的给字，要几个文件的给一排。 */
function fitted(field: Field, value: unknown): unknown {
  if (value === undefined || value === null) return undefined;
  if (field.type === "files" || field.type === "list") return Array.isArray(value) ? value : [value];
  if (field.type === "file") return Array.isArray(value) ? value[0] : value;
  if (field.type === "number") return typeof value === "number" ? value : Number(value);
  if (field.type === "switch") return value === true || value === "true";
  return typeof value === "string" ? value : typeof value === "object" ? JSON.stringify(value, null, 1) : String(value);
}
function filled(step: Step, i: number, have: Record<string, unknown>, got: unknown[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of fieldsOf(step)) {
    const from = step.input?.[field.id];
    if (!from) continue;
    const value = from.is === "fixed" ? from.value : from.is === "ask" ? have[`step${i + 1}_${field.id}`] : from.is === "step" ? inside(got[from.step], from.at) : have[from.is];
    const now = fitted(field, value);
    // 前面那步这次没给出来，不当作没填：不然会做成别的事
    if (now === undefined && from.is === "step") throw new Error(t("chains.nothing", { step: from.step + 1, name: field.title }));
    if (now !== undefined && !(now === "" && field.optional)) out[field.id] = now;
  }
  return out;
}

const GONE = Symbol();
async function take(step: Step, does: Does, input: () => Record<string, unknown>): Promise<unknown> {
  if (step.kind === "wait") {
    await pause(Math.min(LONGEST, Math.max(0, Number(step.value) || 0)) * 1000);
    return undefined;
  }
  if (step.kind === "open") {
    const link = linkOf(step.value);
    if (!link) return (await Shell.open(step.value)) ? undefined : GONE;
    await openUrl(link);
    return undefined;
  }
  if (step.kind === "ability") {
    if (!does.ability || !abilityOf(step.value)) return GONE;
    return (await does.ability(step.value, input())) ?? null;
  }
  if (step.kind === "ai") {
    if (!does.ai) return GONE;
    const text = input().text;
    return does.ai(text ? `${step.value}\n\n${String(text)}` : step.value);
  }
  if (!does.command(step.value)) return GONE;
  await does.settled(step.value);
  return undefined;
}
