// Windows 上语音识别、翻译、抠图用下载到本机的模型，所有工具共用一份。没下载过的先说清楚多大，用户点了才下，下完接着做刚才的事。
// 有界面的用 `gate` 加 `Download`，没有界面的命令用 `asking`。Mac 用系统自带的，不经过这里。
import { accent, Act, activity, ask, AtlasError, Button, colors, type Job, type JobOptions, language, page, post, say, speech, working } from "atlas-sdk";
import { platform, signal, Text, View } from "nsh";

export const WINDOWS = platform.os === "windows";

export interface Model {
  id: string;
  name: () => string;
  /** 大约多少 MB，连第一次要的运行库一起算。 */
  mb: number;
}
export const SPEECH: Model = { id: "speech", name: () => say("语音识别模型", "speech recognition model"), mb: 150 };
export const CUTOUT: Model = { id: "cutout", name: () => say("抠图模型", "cutout model"), mb: 117 };
/** 翻成中文和翻成英文各一个。 */
export const translator = (to: string): Model => ({ id: to.startsWith("en") ? "to-en" : "to-zh", name: () => say("翻译模型", "translation model"), mb: to.startsWith("en") ? 120 : 80 });

/** 要下载什么、多大。 */
export const needs = (...models: Model[]) => say(
  `需要先下载${models.map((one) => `${one.name()}（约 ${one.mb} MB）`).join("和")}，之后可离线使用`,
  `This needs a one-time download of the ${models.map((one) => `${one.name()} (about ${one.mb} MB)`).join(" and the ")}. After that it works offline`,
);
export const percent = (at: number) => `${Math.floor(at * 100)}%`;
export const fetchingText = (model: Model, at: number) => say(`正在下载${model.name()}，${percent(at)}`, `Downloading the ${model.name()}, ${percent(at)}`);

/** 做一件可能要先下载的事。没有 `go` 是先试试，没下载过就抛错；有 `go` 是用户答应下载了，下完接着做。 */
export type Try<T> = (go?: JobOptions) => Job<T>;
export const stoppable = <T,>(done: Promise<T>, stop: () => void = () => {}): Job<T> => Object.assign(done, { stop });
/** 听写的模型在不在。中文和英文是同一个，问哪种都一样。 */
export const hearing: Try<true> = (go) => {
  if (go) { const job = speech.fetch("zh-CN", go); return stoppable(job.then(() => true as const), job.stop); }
  return stoppable(speech.ready({ language: "zh-CN" }).then(({ pack }) => { if (pack === "download") throw new AtlasError("failed", "speech.missing"); return true as const; }));
};
/** 翻成 `to` 的模型在不在。没有只问不翻的调用，拿一个词试。 */
export const translating = (to: string): Try<unknown> => (go) => {
  const from = to.startsWith("en") ? "zh-Hans" : "en";
  return language.translate([from === "en" ? "Hello" : "你好"], { from, to, ...(go && { ...go, download: true }) });
};

/** Atlas 的代号在 `detail`，翻译工具自己的在 `why`。 */
const codes = (error: unknown) => { const { detail = "", why = "" } = error as { detail?: string; why?: string }; return { detail, why }; };
export const isMissing = (error: unknown) => { const { detail, why } = codes(error); return why === "download" || ["speech.missing", "translate.download", "cutout.download"].includes(detail); };
const isStopped = (error: unknown) => { const { detail, why } = codes(error); return detail === "stopped" || why === "stopped"; };
/** 是下载没成，不是下完以后做的事没成。是的话给一句能看的话。 */
export function fetchFailed(error: unknown): string | undefined {
  const { detail, why } = codes(error);
  if (/^(?:sum|status)\b/.test(detail)) return say("模型下载失败，请重试", "Couldn’t download the model. Try again");
  return why === "network" || /^(?:connect|timeout|cut|disk|speech\.download)\b/.test(detail) ? (error as Error).message : undefined;
}

/** 界面里等用户点“下载”。`at` 空着是还没点，`failed` 是上次没下成。 */
export interface Waiting {
  model: Model;
  at?: number;
  failed?: string;
}
/** 一处界面一个，画在 `Download` 里。 */
export function gate() {
  const now = signal<Waiting | null>(null);
  let answer: ((yes: boolean) => void) | undefined;
  let halt: (() => void) | undefined;
  const stop = () => { answer?.(false); halt?.(); };
  const go = async <T,>(model: Model, attempt: Try<T>): Promise<T> => {
    for (let agreed = false; ; agreed = true) {
      try {
        // 下完了就收起来，后面是它自己的事
        const job = attempt(agreed ? { onProgress: (at) => now.set(at < 1 ? { model, at } : null) } : undefined);
        halt = job.stop;
        return await job;
      } catch (error) {
        const failed = agreed ? fetchFailed(error) : undefined;
        if (isStopped(error) || !(failed || (!agreed && isMissing(error)))) throw error;
        now.set({ model, failed });
      } finally {
        halt = undefined;
      }
      if (!(await new Promise<boolean>((done) => (answer = done)))) throw new AtlasError("failed", "stopped");
      answer = undefined;
      now.set({ model, at: 0 });
    }
  };
  return {
    now: () => now(),
    yes: () => answer?.(true),
    stop,
    /** 停了抛 `failed: stopped`。一次只做一件。 */
    run: <T,>(model: Model, attempt: Try<T>): Job<T> => stoppable(go(model, attempt).finally(() => { answer = undefined; now.set(null); }), stop),
  };
}
export type Gate = ReturnType<typeof gate>;

/** 要下载什么、多大，“下载”，下到哪了，“停止”。没事时什么都不画。`panel` 是画在面板里，颜色和按钮跟着面板。 */
export function Download(props: { of: Gate; panel?: boolean; /** 下完会接着做什么。 */ note?: string; /** 还没点时也能取消。 */ cancel?: boolean }) {
  const ink = () => (props.panel ? colors() : page());
  const Press = (one: { title: string; strong?: boolean; run: () => void }) => (
    <If when={props.panel} else={<Act strong={one.strong} title={one.title} onPress={one.run} />}><Button primary={one.strong} title={one.title} onPress={one.run} /></If>
  );
  return (
    <If when={props.of.now()}>
      {(now) => (
        <View testID="download" style={{ gap: 10 }}>
          <Text accessibilityLiveRegion="polite" style={{ fontSize: 13, lineHeight: 19, color: ink().text }}>{now().at === undefined ? now().failed || needs(now().model) : fetchingText(now().model, now().at!)}</Text>
          <If when={props.note}>{(note) => <Text style={{ fontSize: 12, lineHeight: 17, color: ink().sub }}>{note()}</Text>}</If>
          <If when={now().at !== undefined} else={
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Press strong title={now().failed ? say("重试", "Try again") : say("下载", "Download")} run={props.of.yes} />
              <If when={props.cancel}><Press title={say("取消", "Cancel")} run={props.of.stop} /></If>
            </View>
          }>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <View role="progressbar" accessibilityLabel={now().model.name()} accessibilityValue={{ now: Math.floor((now().at ?? 0) * 100), min: 0, max: 100 }} style={{ flex: 1, height: 6, borderRadius: 3, overflow: "hidden", backgroundColor: ink().selected }}>
                <View style={{ height: 6, width: `${(now().at ?? 0) * 100}%`, backgroundColor: accent() }} />
              </View>
              <Press title={say("停止", "Stop")} run={props.of.stop} />
            </View>
          </If>
        </View>
      )}
    </If>
  );
}

export type Need = [model: Model, attempt: Try<unknown>];
/** 看到过在的。试一次翻译要把模型读进内存，不每次都试。 */
const had = new Set<string>();
/** 这几样里还没下载的。别的错不管，真做的时候会说。 */
export async function lacking(all: Need[]): Promise<Need[]> {
  const missing = await Promise.all(all.map(async ([{ id }, attempt]) => !had.has(id) && attempt().then(() => { had.add(id); return false; }, isMissing)));
  return all.filter((_, n) => missing[n]);
}
/** 弹小窗问要不要下载。`no` 是不下载的那个按钮。 */
const agree = async (models: Model[], no = say("以后再说", "Not now")) => (await ask(say(`${needs(...models)}。现在下载吗？`, `${needs(...models)}. Download it now?`), [say("下载", "Download"), no])) === 0;

/** Atlas 只在用户刚用过工具的一分钟里换提示条上的字，快到时写成不会变旧的。 */
const FRESH = 50_000;
/** 用户答应了：下载，下完接着做。进度写在屏幕下方和“正在忙”里，能取消。取消了是 `undefined`。 */
async function carry<T>(model: Model, attempt: Try<T>, doing?: string): Promise<T | undefined> {
  const began = Date.now();
  const title = say(`正在下载${model.name()}`, `Downloading the ${model.name()}`);
  let last = -1;
  const tell = (at: number) => {
    const whole = Math.floor(at * 100);
    if (whole === last) return;
    last = whole;
    // 完了“正在忙”那条就收掉。Atlas 会把它当成用户刚用过，后面还能弹窗
    if (at < 1) void activity.set({ id: "model", title, progress: at });
    else activity.end("model");
    // 提示条过一会儿才出来，太早写字会收不掉
    const past = Date.now() - began;
    if (past > 400) post("ui.progress", { text: at >= 1 ? doing ?? title : past < FRESH ? fetchingText(model, at) : title, cancel: true });
  };
  const job = attempt({ onProgress: tell });
  try {
    return await working(title, job, job.stop);
  } catch (error) {
    if (isStopped(error)) return undefined;
    const failed = fetchFailed(error);
    throw failed ? new Error(failed) : error;
  } finally {
    if (last >= 0 && last < 100) activity.end("model");
  }
}
/** 没有界面的命令用：没下载过就弹小窗问，同意了下载，下完接着做。`doing` 是做的时候提示条上写什么。用户不下载、取消了是 `undefined`。 */
export async function asking<T>(model: Model, doing: string, attempt: Try<T>): Promise<T | undefined> {
  try {
    const job = attempt();
    return await working(doing, job, job.stop);
  } catch (error) {
    if (isStopped(error)) return undefined;
    if (!isMissing(error)) throw error;
  }
  return (await agree([model])) ? carry(model, attempt, doing) : undefined;
}
/** 几样一起问、一样一样下。全下好了是 `true`。 */
export async function fetchAll(all: Need[], no?: string): Promise<boolean> {
  if (!(await agree(all.map(([model]) => model), no))) return false;
  for (const [model, attempt] of all) if ((await carry(model, attempt)) === undefined) return false;
  return true;
}
