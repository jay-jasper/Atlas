// 用哪个 AI，和怎么问它。对话和技能都从这里走。
import { program, type Running, say } from "atlas-sdk";
import { saved } from "../shared/saved";

export type Kind = "claude" | "codex" | "anthropic" | "openai" | "ollama";
export interface Service {
  base: string;
  key: string;
  model: string;
}
/** 密钥跟着设置存在这个工具自己的加密数据库里。 */
const FIRST: Record<Kind, Service> = {
  claude: { base: "", key: "", model: "" },
  codex: { base: "", key: "", model: "" },
  anthropic: { base: "https://api.anthropic.com", key: "", model: "claude-opus-5-6" },
  openai: { base: "https://api.openai.com/v1", key: "", model: "" },
  ollama: { base: "http://127.0.0.1:11434/v1", key: "", model: "" },
};
export const options = saved<{ kind: Kind | ""; services: Partial<Record<Kind, Service>>; system: string }>("options", { kind: "", services: {}, system: "" });
export const service = (kind: Kind): Service => ({ ...FIRST[kind], ...options().services[kind] });
export const kindName = (kind: Kind) => ({ claude: "Claude Code", codex: "Codex", anthropic: "Anthropic", openai: say("OpenAI 或兼容的接口", "OpenAI or compatible"), ollama: "Ollama" })[kind];
export const isCommand = (kind: string) => kind === "claude" || kind === "codex";
/** 没选过就用本机装了的命令，不用填密钥。 */
export async function current(): Promise<Kind | null> {
  await options.ready;
  if (options().kind) return options().kind as Kind;
  return (await program.json<Kind[]>("chat", ["have"], { seconds: 15 }))[0] ?? null;
}
export const modelsOf = (kind: Kind) => program.json<string[]>("chat", ["models"], { input: JSON.stringify({ kind: kind === "anthropic" ? kind : "openai", ...service(kind) }), seconds: 20 });

export interface Turn {
  role: "user" | "assistant";
  text: string;
  images: string[];
}
interface Said {
  id: string;
  add?: string;
  done?: boolean;
  /** 太长被截断了。 */
  cut?: boolean;
  session?: string;
  failed?: string;
}
const waiting = new Map<string, { add: (text: string) => void; done: (said: Said) => void; fail: (error: Error) => void }>();
let helper: Promise<Running> | undefined;
const connect = () =>
  (helper ??= program.start<Said>("chat", ["stay"], {
    message(m) {
      const one = waiting.get(m.id);
      if (m.add) one?.add(m.add);
      if (m.done) one?.done(m);
      if (m.failed !== undefined) one?.fail(new Error(m.failed));
      if (m.done || m.failed !== undefined) waiting.delete(m.id);
    },
    end({ err }) {
      helper = undefined;
      for (const one of waiting.values()) one.fail(new Error(err.trim() || say("意外停了", "Stopped unexpectedly")));
      waiting.clear();
    },
  }));
let count = 0;
/** 问一次，`add` 是陆续到的字。`stop` 之后已经到的还在，不算失败。 */
export function ask(kind: Kind, question: { system?: string; turns: Turn[]; session?: string }, add: (text: string) => void): { done: Promise<{ session?: string; cut?: boolean; stopped?: boolean }>; stop: () => void } {
  const id = `${Date.now()}-${++count}`;
  let stop = () => {};
  const done = new Promise<{ session?: string; cut?: boolean; stopped?: boolean }>((resolve, reject) => {
    waiting.set(id, { add, done: resolve, fail: reject });
    stop = () => {
      if (!waiting.delete(id)) return;
      void helper?.then((h) => h.send({ cancel: id }));
      resolve({ stopped: true });
    };
    connect().then((h) => h.send({ id, kind: kind === "ollama" ? "openai" : kind, ...service(kind), system: question.system ?? "", session: question.session ?? "", turns: question.turns })).catch(reject);
  });
  return { done, stop: () => stop() };
}
