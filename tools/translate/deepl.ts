// DeepL。翻文字、翻截图都用它。密钥由 Atlas 收着，这里只写名字，请求发出去以前才填。
import { AtlasError, type NetAnswer, net, say, secrets } from "atlas-sdk";
import { Trouble, troubleOf } from "./trouble";

/** 免费的和付费的是两个地址，看密钥的结尾就知道是哪种。 */
export type Plan = "" | "free" | "pro";
const HOMES = { free: "https://api-free.deepl.com", pro: "https://api.deepl.com" };
const KEY = "deepl";
/** 存好密钥，返回是哪种；空的是去掉。 */
export async function keepKey(key: string): Promise<Plan> {
  if (!key) {
    await secrets.remove(KEY);
    return "";
  }
  const plan = key.endsWith(":fx") ? "free" : "pro";
  await secrets.set(KEY, key, { for: HOMES[plan] });
  return plan;
}

export interface Asked {
  text: string;
  to: string;
  /** 用户定了才写，本机认的不如它自己认的准。 */
  from?: string;
  /** 前后几句，只帮它看懂，不翻，也不算额度。 */
  context?: string;
}
const TARGETS: Record<string, string> = { en: "EN-US", pt: "PT-BR", "zh-Hans": "ZH-HANS", "zh-Hant": "ZH-HANT" };
export const bodyOf = ({ text, to, from, context }: Asked) => ({
  text: [text], target_lang: TARGETS[to] ?? to.toUpperCase(),
  // 原文的语言不分地区
  ...(from ? { source_lang: from.split("-")[0]!.toUpperCase() } : {}), ...(context ? { context } : {}),
});
/** 对方回的不是 200 时算哪一种。429 是问得太快，过一会儿就好；456 才是额度用完。 */
export function refusal(status: number, text: string): Trouble {
  let said = text.slice(0, 200);
  try {
    const body = JSON.parse(text) as { message?: string; error?: { message?: string } };
    said = body.error?.message ?? body.message ?? "";
  } catch { /* 不是 JSON 就用原话 */ }
  if (status === 401 || status === 403) return new Trouble("key", say("DeepL 不认这个密钥，看看有没有抄漏", "DeepL didn’t accept this key. Check that it’s complete"));
  if (status === 456) return new Trouble("quota", say("DeepL 这个月的额度用完了", "Your DeepL quota for this month is used up"));
  if (status === 429) return new Trouble("busy", say("DeepL 说问得太快了，等了几次还是不行。过一会儿再试", "DeepL is getting too many requests, even after a few waits. Try again in a moment"));
  if (status === 413) return new Trouble("long", say("这一段太长，DeepL 收不下", "That’s too long for DeepL"));
  if (status >= 500) return new Trouble("busy", say("DeepL 那边现在忙，过一会儿再试", "DeepL is busy right now. Try again in a moment"));
  return new Trouble("other", say(`DeepL 没有翻（${status}）${said ? `：${said}` : ""}`, `DeepL didn’t translate it (${status})${said ? `: ${said}` : ""}`));
}
/** 等多久再试第 `turn` 次；对方说了等多久就照它的。 */
export const restOf = (turn: number, after?: string) => (Number(after) > 0 ? Math.min(Math.max(Number(after), 0.5), 30) : 2 ** turn * (1 + Math.random() * 0.3));

export interface Waits {
  /** 要等一会儿再试了。 */
  waiting?: () => void;
  /** 交出怎么停下。 */
  hold?: (stop: () => void) => void;
}
/** 太快了、对方忙、网断了一下，都等一等自己再试，一次比一次久，最多再试四次。 */
export async function deepl(plan: Plan, asked: Asked, { waiting, hold }: Waits = {}): Promise<string> {
  if (!plan) throw new Trouble("key", say("还没填 DeepL 的密钥", "Add your DeepL key first"));
  let stopped = false;
  for (let turn = 0; ; turn++) {
    const job = net.send(`${HOMES[plan]}/v2/translate`, { method: "POST", headers: { Authorization: { secret: KEY, before: "DeepL-Auth-Key " }, "Content-Type": "application/json" }, body: JSON.stringify(bodyOf(asked)), seconds: 30 });
    hold?.(() => { stopped = true; job.stop(); });
    let wrong: Trouble;
    let after: string | undefined;
    try {
      const answer: NetAnswer = await job;
      if (answer.status === 200) {
        const made = (JSON.parse(answer.text) as { translations?: { text?: string }[] }).translations?.[0]?.text;
        if (made === undefined) throw new Trouble("other", say("DeepL 没有给译文", "DeepL sent no translation"));
        return made;
      }
      wrong = refusal(answer.status, answer.text);
      after = Object.entries(answer.headers).find(([name]) => name.toLowerCase() === "retry-after")?.[1];
      if (wrong.why !== "busy") throw wrong;
    } catch (error) {
      if (stopped) throw new Trouble("stopped", "");
      wrong = troubleOf(error);
      const shaky = wrong.why === "busy" || error instanceof AtlasError && (error.detail === "cut" || error.detail === "timeout");
      if (!shaky) throw wrong;
    }
    if (turn === 4) throw wrong;
    waiting?.();
    // 等着的时候叫停，马上就停
    await new Promise<void>((next) => {
      const timer = setTimeout(next, restOf(turn, after) * 1000);
      hold?.(() => { stopped = true; clearTimeout(timer); next(); });
    });
    if (stopped) throw new Trouble("stopped", "");
  }
}
