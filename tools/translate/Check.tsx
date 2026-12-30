// 翻回来核对：把译文翻回原文的语言，一段一段和原文对着看。点了才翻，用的是翻出译文的那一家。
import { colors, page, say, Symbol } from "atlas-sdk";
import { cleanup, effect, signal, Text, untracked, View } from "nsh";
import { type Answer, costOf, type Engine, languageOf, listed, type More, nameOf, now, type Run, translate, type Trouble } from "./engine";
import { blocksOf, pairsOf } from "./pages";
import { Margin } from "./Paper";

/** 翻回来的几份。换个引擎看看再回来，不用再花一次额度。只在内存里。 */
const kept = signal<Record<string, Answer>>({});
const MANY = 20;
const put = (key: string, next: (old?: Answer) => Answer) => kept.update(({ [key]: old, ...rest }) => ({ ...Object.fromEntries(Object.entries(rest).slice(1 - MANY)), [key]: next(old) }));

/** 点以前就写清楚要花多少。 */
export function priceOf(engine: Engine, text: string): string {
  const cost = costOf(engine, text);
  if (!cost) return "";
  if ("letters" in cost) return say(`会再用 ${cost.letters} 个字的 DeepL 额度`, `Uses ${cost.letters} more characters of your DeepL quota`);
  return say(`会再用 ${cost.times} 次${nameOf("ai")}的额度`, `Asks ${nameOf("ai")} ${cost.times === 1 ? "once more" : `${cost.times} more times`}, from your quota`);
}

export function Check(props: { source: string; answer: Answer; engine: Engine; setup: () => void; /** 画在小窗里。 */ panel?: boolean }) {
  const ink = () => (props.panel ? colors() : page());
  const key = () => [props.engine, props.answer.from, props.answer.to, props.source, props.answer.text].join("\n");
  const back = () => kept()[key()];
  const going = () => back()?.state === "going";
  let run: Run | undefined;
  /** `run` 翻的是哪一份。 */
  let doing = "";
  const settle = (mine: string, job: Promise<unknown>) =>
    void job.then(
      () => put(mine, (old) => ({ ...old!, state: "done" })),
      (error: Trouble) => put(mine, (old) => ({ ...old!, ...(error.why === "stopped" ? { state: "stopped" as const } : { state: "failed" as const, trouble: error }) })),
    );
  const start = () => {
    const { from, to, text } = props.answer;
    const mine = key();
    const into = listed(from) || from;
    put(mine, () => ({ from: to, to: into, text: "", rows: [], state: "going" }));
    // 译文的断行是一段对一段来的，不再接
    run = translate(props.engine, text, into, { from: to, join: false, hear: (part) => put(mine, (old) => ({ ...old!, ...part })) });
    doing = mine;
    settle(mine, run.done);
  };
  const again = (more: Pick<More, "link" | "download"> = {}) => {
    if (!run || doing !== key()) return start();
    put(doing, (old) => ({ ...old!, state: "going", trouble: undefined }));
    settle(doing, run.again(more));
  };
  // 原文改了、换了一家，没翻完的不接着花额度
  effect(() => {
    const mine = key();
    untracked(() => doing !== mine && run?.stop());
  });
  cleanup(() => run?.stop());
  const pairs = () => pairsOf(blocksOf(props.source, now().join), props.answer.rows, back()!.rows).filter((one) => one.back);
  const size = () => (props.panel ? 14 : 15);
  return (
    <View style={{ marginTop: props.panel ? 0 : 16, backgroundColor: props.panel ? "transparent" : page().water }}>
      <If when={back()} else={
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 9, rowGap: 4 }}>
          <View role="button" accessibilityLabel={[say("翻回来核对", "Translate back to check"), priceOf(props.engine, props.answer.text)].filter(Boolean).join("，")} onPress={start} hoverStyle={{ opacity: 0.8 }} style={{ height: 28, paddingHorizontal: 11, gap: 6, borderRadius: 14, flexDirection: "row", alignItems: "center", backgroundColor: ink().selected }}>
            <Symbol name="arrow.uturn.backward" size={11} color={ink().text} />
            <Text style={{ fontSize: 12, fontWeight: 500, color: ink().text }}>{say("翻回来核对", "Translate back to check")}</Text>
          </View>
          <If when={priceOf(props.engine, props.answer.text)}>{(price) => <Text style={{ flexShrink: 1, maxWidth: "100%", fontSize: 12, lineHeight: 17, color: ink().sub }}>{price()}</Text>}</If>
        </View>
      }>
        <View testID="back" style={{ padding: 14, gap: 10, borderRadius: 12, backgroundColor: props.panel ? colors().land : page().panel }}>
          <View style={{ gap: 2 }}>
            <Text style={{ fontSize: 12, fontWeight: 600, color: ink().text }}>{say(`译文翻回${languageOf(back()!.to)}`, `Back into ${languageOf(back()!.to)}`)}</Text>
            <Text style={{ fontSize: 12, lineHeight: 17, color: ink().sub }}>{say("只供参考。意思对得上，也不代表翻对了", "A rough check only. A match doesn’t prove the translation is right")}</Text>
          </View>
          <Each of={pairs()} key="index">
            {(pair) => (
              <View style={{ gap: 1 }}>
                <Text style={{ fontSize: 12, lineHeight: 18, color: ink().sub }}>{pair().source}</Text>
                <Text style={{ userSelect: "text", fontSize: size(), lineHeight: size() + 8, color: ink().text }}>{pair().back}</Text>
              </View>
            )}
          </Each>
          <If when={going()}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 9 }}>
              <Text style={{ fontSize: 12, color: ink().sub }}>{back()!.waiting ? say("对方让等一等，马上自己再试", "Asked to wait. Retrying soon") : say("正在翻回来", "Translating back")}</Text>
              <View role="button" accessibilityLabel={say("别翻回来了", "Stop translating back")} onPress={() => run?.stop()} hoverStyle={{ opacity: 0.8 }} style={{ height: 24, paddingHorizontal: 10, borderRadius: 12, justifyContent: "center", backgroundColor: ink().selected }}><Text style={{ fontSize: 12, color: ink().text }}>{say("停", "Stop")}</Text></View>
            </View>
          </If>
          <If when={back()!.state === "failed" || back()!.state === "stopped"}><Margin panel answer={back()!} ways={{ again, setup: props.setup }} /></If>
        </View>
      </If>
    </View>
  );
}
