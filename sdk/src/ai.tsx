// 用用户接好的 AI。工具不知道用户的账号和密钥，也不用自己做设置。要 `ai.ask`。
import { effect, host, signal, Text, View } from "nsh";
import { Menu } from "nsh/desktop";
import { Act, page, Symbol } from "./Desk";
import { Button } from "./Form";
import { AtlasError, call, colors, post, say } from "./host";
import { perform } from "./tool";
import { SettingRow } from "./Settings";

export interface AiTurn {
  role: "user" | "assistant";
  text: string;
  /** 图片在哪。只能是工具自己数据文件夹里的。 */
  images?: string[];
}
export interface AiQuestion {
  /** 每次都带上的要求。 */
  system?: string;
  turns: AiTurn[];
  /** `fast` 是翻译、改错字这类要快的；不写是要好的。用哪个模型由用户定。 */
  size?: "fast" | "good";
  /** 这一次改用哪家，`ai.links` 里的编号；不写就照用户定的。 */
  link?: string | null;
  /** 指定模型，`ai.models` 里的编号。 */
  model?: string;
  /** 还会接着聊：本机命令那边留着这次对话，下次把 `session` 带回去。 */
  keep?: boolean;
  session?: string;
}
export interface AiAnswer {
  text: string;
  /** 太长，说到一半停了。 */
  cut: boolean;
  /** 用户叫停的。 */
  stopped: boolean;
  session?: string;
  /** 是哪家答的。 */
  link?: string;
}
export interface AiJob {
  /** 没成会抛 `AiError`。 */
  done: Promise<AiAnswer>;
  stop: () => void;
}
export interface AiLink {
  id: string;
  name: string;
  /** 怎么接的，例如 `anthropic`、`openai`、`chatgpt`、`claude`。 */
  kind: string;
}
export interface AiNow extends AiLink {
  fast: string;
  good: string;
  /** 用户给这个工具单独定了这家，不是跟着默认的。 */
  fixed: boolean;
  /** 用户许它随时用。不许的话，用户没在用这个工具时会被拒绝。 */
  background: boolean;
}

/** 为什么没成。`why`：`none` 没接、`denied` 没允许、`signin` 要重新登录、`key` 密钥不对、`limit` 到上限、`region` 这里不能用、`network` 连不上、`refused` 对方不肯答、`long` 太长、`busy` 太忙、`cap` 用户给它定的每天次数用完了、`background` 用户没在用这个工具，别的都算 `other`。 */
export class AiError extends Error {
  constructor(readonly why: string, text: string, /** 用的是哪家。 */ readonly link?: string) {
    super(text);
  }
}
const wordsOf = (why: string) =>
  ({
    none: say("还没有接 AI", "No AI is connected yet"),
    denied: say("还没有允许它用 AI", "It isn’t allowed to use AI"),
    background: say("你没在用这个工具，它不能自己问 AI。可以在 Atlas 的“AI”页给它打开", "It can’t use AI while you’re not using it. You can turn that on in Atlas, on the AI page"),
    network: say("连不上，请看看网络", "Can’t connect. Check your network"),
    missing: say("这台电脑上找不到那个命令了", "That command is no longer on this computer"),
    picture: say("读不了这张图片", "That image can’t be read"),
    busy: say("排着的太多了，等一会儿再问", "Too many are waiting. Try again in a moment"),
    cap: say("今天问的次数到了你定的上限", "It reached the daily limit you set"),
    broken: say("答到一半断了", "The answer broke off"),
  })[why] ?? say("AI 没有回答", "The AI didn’t answer");
function trouble(error: unknown, link?: string | null): AiError {
  if (error instanceof AiError) return error;
  link ??= undefined;
  if (error instanceof AtlasError && error.code === "denied") return new AiError("denied", wordsOf("denied"), link);
  const [, why = "other", text = ""] = /ai:([a-z]+):([^]*)$/.exec((error as Error).message ?? "") ?? [];
  if (why === "none" && link) return new AiError(why, say("原来用的那一家已经不在了", "The AI it used is no longer connected"), link);
  return new AiError(why, text || wordsOf(why), link);
}
const asked = <T,>(name: string, data: unknown = null) => call<T>(name, data).catch((error: unknown) => { throw trouble(error); });

/** 正在答的几次，陆续到的字按编号分给它们。 */
const answering = new Map<string, (more: string) => void>();
const changes = signal(0);
let listening = false;
function listen(): void {
  if (listening) return;
  listening = true;
  host.on("ai.add", (data) => {
    const { id, text } = data as unknown as { id: string; text: string };
    answering.get(id)?.(text);
  });
  host.on("ai.changed", () => changes.update((n) => n + 1));
}
let count = 0;

export const ai = {
  /** 问一次。`more` 是陆续到的字。叫停以后已经到的还在，不算出错。 */
  ask(question: AiQuestion, more?: (text: string) => void): AiJob {
    listen();
    const id = `${Date.now().toString(36)}-${++count}`;
    let text = "";
    answering.set(id, (add) => {
      text += add;
      more?.(add);
    });
    const done = call<{ text: string; cut?: boolean | null; session?: string | null; link: string }>("ai.ask", { id, ...question })
      .then(
        (made): AiAnswer => ({ text: made.text, cut: made.cut === true, stopped: false, session: made.session ?? undefined, link: made.link }),
        (error: unknown): AiAnswer => {
          const why = trouble(error, question.link);
          if (why.why === "stopped") return { text, cut: false, stopped: true };
          throw why;
        },
      )
      .finally(() => answering.delete(id));
    return { done, stop: () => post("ai.stop", { id }) };
  },
  /** 现在用的是哪家；一家都没接是 `null`。 */
  now: () => asked<AiNow | null>("ai.now"),
  /** 用户接好的几家。 */
  links: () => asked<AiLink[]>("ai.links"),
  models: (link: string) => asked<{ id: string; name: string }[]>("ai.models", { link }),
  /** 以后都用哪家，`null` 是跟着默认的。只在用户自己选了的时候用。 */
  choose: (link: string | null) => asked<void>("ai.choose", { link }),
  /** 打开 Atlas 的“AI”页让用户去接；`usage` 是去看还剩多少。 */
  connect: (usage = false) => post("ai.connect", { manage: usage }),
  /** 用户换了、接了新的就加一。在 `resource` 里读它，就会跟着重读。 */
  changed(): number {
    listen();
    return changes();
  },
};

/** 工具自己的设置里选用哪家的一行。 */
export function AiLine(props: { title?: string; note?: string }) {
  const now = signal<AiNow | null | undefined>(undefined);
  const links = signal<AiLink[]>([]);
  const wrong = signal("");
  const load = async () => {
    try {
      const [one, all] = await Promise.all([ai.now(), ai.links()]);
      now.set(one);
      links.set(all);
      wrong.set("");
    } catch (error) {
      now.set(null);
      wrong.set((error as Error).message);
    }
  };
  effect(() => {
    ai.changed();
    void load();
  });
  const title = () => props.title ?? say("用哪个 AI", "AI");
  const shown = () => (now() ? (now()!.fixed ? now()!.name : say(`跟着默认的：${now()!.name}`, `Default: ${now()!.name}`)) : now() === null ? say("去接入", "Connect") : "");
  const pick = (link: string | null) => void perform(() => ai.choose(link).then(load));
  const open = () =>
    now()
      ? void Menu.popup([
          { label: say("跟着默认的", "Use the default"), checked: !now()!.fixed, onSelect: () => pick(null) },
          { type: "separator" as const },
          ...links().map((one) => ({ label: one.name, checked: now()!.fixed && now()!.id === one.id, onSelect: () => pick(one.id) })),
          { type: "separator" as const },
          { label: say("接入更多", "Connect more"), onSelect: () => ai.connect() },
        ])
      : ai.connect();
  return (
    <SettingRow title={title()} note={wrong() || (props.note ?? say("内容只发给它。账号和密钥在 Atlas 里，这个工具看不到", "Only it receives your text. Accounts and keys stay in Atlas, out of this tool’s reach"))}>
      <View role="button" accessibilityLabel={`${title()}，${shown()}`} onPress={open} style={{ maxWidth: 240, height: 28, paddingLeft: 12, paddingRight: 9, gap: 6, borderRadius: 14, flexDirection: "row", alignItems: "center", backgroundColor: page().selected }}>
        <Text style={{ flexShrink: 1, fontSize: 12, fontWeight: 500, numberOfLines: 1, color: page().text }}>{shown()}</Text>
        <Symbol name="chevron.up.chevron.down" size={9} color={page().sub} />
      </View>
    </SettingRow>
  );
}

const CONNECT = ["none", "signin", "key", "missing", "background", "denied", "cap"];
/**
 * 没答成时，写为什么、接下来能点什么。这里不会自己换一家：换了就是把文字发给另一家公司，要用户点，或者先在 Atlas 的“AI”页定好备用的。
 * `again` 是再问一次，带着编号就是用那家。`panel` 是画在搜索面板里。
 */
export function AiTrouble(props: { error: { why: string; message: string; link?: string }; again?: (link?: string) => unknown; panel?: boolean }) {
  const others = signal<AiLink[]>([]);
  const why = () => props.error.why;
  effect(() => {
    const [from, reason] = [props.error.link, why()];
    others.set([]);
    if ((reason === "none" && !from) || reason === "denied" || reason === "background") return;
    void Promise.all([ai.links(), from ? null : ai.now()]).then(([all, now]) => others.set(all.filter((one) => one.id !== (from ?? now?.id)).slice(0, 3)), () => {});
  });
  const act = (title: string, run: () => unknown) =>
    props.panel ? <Button title={title} onPress={() => void perform(run)} /> : <Act title={title} onPress={() => perform(run)} />;
  const ink = () => (props.panel ? colors() : page());
  return (
    <View style={{ gap: 9 }}>
      <Text accessibilityLiveRegion="polite" style={{ fontSize: 13, lineHeight: 19, color: ink().text }}>{props.error.message}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        <If when={CONNECT.includes(why())}>{act(why() === "denied" || why() === "background" ? say("去 Atlas 里允许", "Allow it in Atlas") : why() === "cap" ? say("去改上限", "Change the limit") : say("去接入", "Open AI settings"), () => ai.connect())}</If>
        <If when={why() === "limit"}>{act(say("管理用量", "Manage usage"), () => ai.connect(true))}</If>
        <If when={props.again}>{act(say("再试", "Try again"), () => props.again!())}</If>
        <If when={props.again}><Each of={others()} key={(one) => one.id}>{(one) => act(say(`用 ${one().name} 再试`, `Try with ${one().name}`), () => props.again!(one().id))}</Each></If>
      </View>
    </View>
  );
}
