// 怎么翻：选哪个引擎、翻成什么、停下打字再翻。面板和翻译台共用。
import { insert, look, program, say, toast } from "atlas-sdk";
import { effect, signal, untracked } from "nsh";
import { LANGUAGES } from "../shared/languages";
import { saved } from "../shared/saved";

export type Engine = "system" | "deepl" | "ai";
export interface Made {
  from: string;
  to: string;
  text: string;
}
export type Answers = Partial<Record<Engine, Made | { failed: string }>>;

/** 密钥跟着设置存在这个工具自己的加密数据库里。 */
export const FIRST = { mine: "", other: "", engines: ["system"] as Engine[], deepl: "", base: "", key: "", model: "", history: true };
export const options = saved("options", FIRST);
export const now = () => {
  const o = { ...FIRST, ...options() };
  return { ...o, mine: o.mine || (look().chinese ? "zh-Hans" : "en"), other: o.other || (look().chinese ? "en" : "zh-Hans") };
};
export const nameOf = (engine: Engine) => ({ system: say("系统翻译", "macOS"), deepl: "DeepL", ai: now().model || "AI" })[engine];
const known = (id: string) => LANGUAGES.find((l) => l.value === id) ?? LANGUAGES.find((l) => l.value.split("-")[0] === id.split("-")[0]);
export const languageOf = (id: string) => known(id)?.title ?? id;
/** 认出来的语言对应列表里的哪一个；没认出来是空的，也就是自动。 */
export const listed = (id: string) => (id ? (known(id)?.value ?? "") : "");

/** 程序要知道的设置：哪家引擎、翻成什么、密钥。 */
export const asked = (engine: Engine) => {
  const o = now();
  return { engine, mine: o.mine, other: o.other, base: o.base, model: o.model, key: engine === "deepl" ? o.deepl : o.key };
};
export const go = (engine: Engine, text: string, to: string) => program.json<Made>("translate", ["go"], { input: JSON.stringify({ ...asked(engine), text, to }), seconds: 300 });
export async function put(text: string): Promise<void> {
  if ((await insert({ text, restore: true })).copied) toast(say("已复制，按 ⌘V 粘贴", "Copied. Press ⌘V to paste"));
}

/** 跟着原文翻：停下打字再翻，旧结果不盖新结果。`had` 是已经有的译文，不用再翻；`done` 是翻好了一份。 */
export function following(text: () => string, to: () => string, more: { had?: (typed: string, target: string) => Answers | undefined; done?: (typed: string, engine: Engine, made: Made) => void } = {}) {
  const made = signal<Answers>({});
  let round = 0;
  effect(() => {
    const [typed, target, engines] = [text().trim(), to(), now().engines];
    const mine = ++round;
    if (!typed) return made.set({});
    const old = untracked(() => more.had?.(typed, target)) ?? {};
    const left = engines.filter((engine) => !old[engine] || "failed" in old[engine]!);
    if (left.length < engines.length) made.set(old);
    if (!left.length) return;
    // 打字停一下再翻
    setTimeout(() => {
      if (mine !== round) return;
      made.set(old);
      for (const engine of left) {
        go(engine, typed, target).then(
          (done) => {
            if (mine !== round) return;
            made.update((all) => ({ ...all, [engine]: done }));
            more.done?.(typed, engine, done);
          },
          (error: Error) => mine === round && made.update((all) => ({ ...all, [engine]: { failed: error.message } })),
        );
      }
    }, 450);
  });
  const best = () => now().engines.map((e) => made()[e]).find((m): m is Made => !!m && "text" in m);
  return { made, best };
}
