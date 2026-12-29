// 连着做：几条命令、几个应用或网址排成一条，搜得到，也能配一个快捷键。只管一步接一步；要看条件的用“自动化”工具。
import { Shell } from "atlas-native";
import { openUrl } from "nsh";
import { type Chain, pref, setPref, type Step } from "./prefs";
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

export interface Does {
  /** 运行一条命令，用不了是 `false`。 */
  command: (id: string) => boolean;
  /** 等它回话，最多几秒。 */
  settled: (id: string) => Promise<void>;
  say: (text: string, failed?: boolean) => void;
}
const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
let running: symbol | null = null;
/** 从头做到尾；一步不行就停在那，说清楚是第几步。同时只跑一条，再按一次是重来。 */
export async function runChain(chain: Chain, does: Does): Promise<void> {
  const mine = (running = Symbol());
  for (const [i, step] of chain.steps.entries()) {
    if (running !== mine) return;
    const ok = await take(step, does);
    if (!ok) {
      running = null;
      return does.say(t("chains.stopped", { step: i + 1, name: step.title }), true);
    }
    if (i < chain.steps.length - 1 && step.kind !== "wait") await pause(GAP_MS);
  }
  if (running === mine) running = null;
}
async function take(step: Step, does: Does): Promise<boolean> {
  if (step.kind === "wait") {
    await pause(Math.min(LONGEST, Math.max(0, Number(step.value) || 0)) * 1000);
    return true;
  }
  if (step.kind === "open") {
    const link = linkOf(step.value);
    if (!link) return Shell.open(step.value);
    await openUrl(link);
    return true;
  }
  if (!does.command(step.value)) return false;
  await does.settled(step.value);
  return true;
}
