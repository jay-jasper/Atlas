// 用 AI：能接哪几家、接了哪几家。密钥只在 `atlas-native` 的 `ai.rs` 里，这里看不到。
import { effect, signal, untracked } from "nsh";
import { Ai, Tools } from "atlas-native";
import { t } from "./text";
import { tools } from "./tools";

/** 接一家的方式。`login` 是在浏览器里授权，`command` 是用本机装好的命令，`near` 是开在这台电脑上的服务。 */
export type Way = "key" | "login" | "command" | "near" | "custom";
export interface Preset {
  id: string;
  way: Way;
  /** 小程序照它决定怎么说话，见 `app/ai/src/main.rs`。 */
  kind: string;
  name: string;
  base?: string;
  /** 去哪拿密钥，或者去哪装。 */
  page?: string;
  color: string;
}
const key = (id: string, name: string, base: string, page: string, color: string, kind = "openai"): Preset => ({ id, way: "key", kind, name, base, page, color });
/** 地址都不带密钥访问过，2026-12-30。 */
export const PRESETS: readonly Preset[] = [
  { id: "chatgpt", way: "login", kind: "chatgpt", name: "ChatGPT", base: "https://api.openai.com/v1", page: "https://chatgpt.com/settings/usage", color: "#1F1F1F" },
  { id: "openrouter-login", way: "login", kind: "openai", name: "OpenRouter", base: "https://openrouter.ai/api/v1", page: "https://openrouter.ai/activity", color: "#5B5BD6" },
  { id: "console", way: "command", kind: "console", name: "Claude Console", base: "https://api.anthropic.com", page: "https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart", color: "#B5573A" },
  { id: "claude-code", way: "command", kind: "claude", name: "Claude Code", page: "https://code.claude.com/docs/en/setup", color: "#B5573A" },
  { id: "codex", way: "command", kind: "codex", name: "Codex", page: "https://github.com/openai/codex", color: "#1F1F1F" },
  { id: "agy", way: "command", kind: "agy", name: "Antigravity", page: "https://antigravity.google", color: "#2F6FDE" },
  { id: "copilot", way: "command", kind: "copilot", name: "GitHub Copilot", page: "https://github.com/github/copilot-cli", color: "#4B4F58" },
  { id: "grok", way: "command", kind: "grok", name: "Grok", page: "https://x.ai/cli", color: "#1F1F1F" },
  { id: "opencode", way: "command", kind: "opencode", name: "OpenCode", page: "https://opencode.ai", color: "#4B4F58" },
  { id: "ollama", way: "near", kind: "openai", name: "Ollama", base: "http://127.0.0.1:11434/v1", page: "https://ollama.com/download", color: "#4B4F58" },
  { id: "lmstudio", way: "near", kind: "openai", name: "LM Studio", base: "http://127.0.0.1:1234/v1", page: "https://lmstudio.ai", color: "#5A4FCF" },
  key("claude", "Claude", "https://api.anthropic.com", "https://platform.claude.com/settings/keys", "#B5573A", "anthropic"),
  key("openai", "OpenAI", "https://api.openai.com/v1", "https://platform.openai.com/api-keys", "#1F1F1F"),
  key("gemini", "Gemini", "https://generativelanguage.googleapis.com/v1beta/openai", "https://aistudio.google.com/apikey", "#2F6FDE"),
  key("deepseek", "DeepSeek", "https://api.deepseek.com/v1", "https://platform.deepseek.com/api_keys", "#3D5AFE"),
  key("qwen", "通义千问", "https://dashscope.aliyuncs.com/compatible-mode/v1", "https://bailian.console.aliyun.com/", "#6A4BDB"),
  key("kimi", "Kimi", "https://api.moonshot.cn/v1", "https://platform.moonshot.cn/console/api-keys", "#1F1F1F"),
  key("zhipu", "智谱", "https://open.bigmodel.cn/api/paas/v4", "https://open.bigmodel.cn/usercenter/apikeys", "#2F6FDE"),
  key("silicon", "硅基流动", "https://api.siliconflow.cn/v1", "https://cloud.siliconflow.cn/account/ak", "#7A3FE0"),
  key("openrouter", "OpenRouter", "https://openrouter.ai/api/v1", "https://openrouter.ai/keys", "#5B5BD6"),
  { id: "custom", way: "custom", kind: "openai", name: "", base: "", color: "#4B4F58" },
];
/**
 * 真的试过“不许动手”拦得住的命令。没试过的先不列，做法见设计稿 2.3 节。
 * shortcut: 只有这两个；`agy`、`copilot`、`grok`、`opencode` 的程序写好了，试过就加到这里。
 */
export const CHECKED = ["claude", "codex", "console"];
const PLACES: Record<string, string> = { "通义千问": "Qwen", "智谱": "Zhipu", "硅基流动": "SiliconFlow" };
export const presetName = (one: Preset) => (one.id === "custom" ? t("ai.custom") : t("ai.lang") === "en" ? (PLACES[one.name] ?? one.name) : one.name);
export const presetOf = (id: string | null | undefined) => PRESETS.find((one) => one.id === id);

export interface Link {
  id: string;
  kind: string;
  preset?: string | null;
  name: string;
  base?: string | null;
  fast?: string | null;
  good?: string | null;
  /** 命令是用套餐还是用密钥登录的：`plan`、`key`。 */
  how?: string | null;
  /** 一天最多问几次；空的是不限。 */
  cap?: string | null;
  /** 密钥最后四位；不是自己填的就是空的。 */
  tail: string;
  /** 这七天问了几次。 */
  week: number;
}
export interface AiState {
  links: Link[];
  main: string | null;
  /** 默认的用不了时换谁；没定就不换。 */
  spare?: string | null;
  /** 发出去以前遮住密钥、密码、邮箱。 */
  veil?: boolean;
  picks: Record<string, { link: string | null; background: boolean }>;
  /** 这七天每个工具问了几次。 */
  week: Record<string, number>;
}
let told: string | undefined;
const state = signal<AiState>({ links: [], main: null, picks: {}, week: {} });
export const ai = () => state();
export async function loadAi(): Promise<void> {
  state.set((await Ai.state()) as unknown as AiState);
}
/** 换了默认的、接了新的：告诉能用 AI 的工具，它们重读一次。 */
effect(() => {
  const now = JSON.stringify([ai().links.map((one) => [one.id, one.name, one.fast, one.good]), ai().main, Object.entries(ai().picks).map(([tool, one]) => [tool, one.link, one.background])]);
  if (now === told) return;
  const first = told === undefined;
  told = now;
  if (first) return;
  for (const tool of untracked(tools)) if (tool.enabled && tool.permissions?.some((one) => one.name === "ai.ask" && one.decision === "allowed")) Tools.send(tool.id, "ai.changed", null as never);
});
export const linkOf = (id: string | null | undefined) => ai().links.find((one) => one.id === id);
/** 这个工具现在用哪家：它固定的，不然是默认的。 */
export const linkFor = (tool: string) => linkOf(ai().picks[tool]?.link) ?? linkOf(ai().main);

export interface Model { id: string; name: string }
/** 装着的命令登没登录；说不准的是空的。 */
export interface Command { kind: string; signed: boolean | null; how: string | null }
export interface Found { commands: Command[]; near: { preset: string; models: Model[] }[] }
export const found = signal<Found | null>(null);
export async function findNear(): Promise<void> {
  found.set((await Ai.find()) as unknown as Found);
}

/** 密钥一看就是别家的，就不发出去：贴错地方等于把它交给另一家公司。 */
const HEADS: [RegExp, string][] = [[/^sk-ant-/, "claude"], [/^sk-or-/, "openrouter"], [/^AIza/, "gemini"], [/^sk-proj-/, "openai"]];
export const keyOwner = (secret: string) => presetOf(HEADS.find(([head]) => head.test(secret.trim()))?.[1]);

/** 不会聊天的：找图、听写、画画、排序用的。 */
const OTHER = /embed|whisper|tts|dall-?e|moderation|realtime|transcri|audio|rerank|ocr|image|video|speech|asr|guard/i;
const SMALL = /haiku|mini|flash|nano|lite|small|turbo|fast|air|[-:]\d{1,2}b\b/i;
export const talkers = (models: Model[]) => models.filter((one) => !OTHER.test(one.id));
/** 猜哪个快、哪个好，用户能改。 */
export function guess(models: Model[]): { fast: string; good: string } {
  const all = talkers(models).map((one) => one.id);
  const known = (id: string) => all.find((one) => one === id);
  const good = known("claude-opus-5-6") ?? all.find((id) => !SMALL.test(id)) ?? all[0] ?? "";
  return { fast: known("claude-haiku-5-5") ?? all.find((id) => SMALL.test(id)) ?? good, good };
}

const WHY = ["none", "background", "broken", "network", "missing", "picture", "stopped", "cap"] as const;
/** 为什么没成，给人看的一句。原生那边给的是 `ai:<为什么>:<说明>`。 */
export function reason(error: unknown): { why: string; text: string } {
  const said = String((error as Error)?.message ?? error).replace(/^Error: /, "");
  const [, why = "other", text = said] = /ai:([a-z]+):([^]*)$/.exec(said) ?? [];
  const known = WHY.find((one) => one === why);
  return { why, text: text || (known ? t(`ai.why.${known}`) : t("ai.why.other")) };
}
