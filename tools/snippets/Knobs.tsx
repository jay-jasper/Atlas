// 光标停在一块变量上时，在这里改它：要填的叫什么、日期是哪天、放进来的是哪个片段。
import { Act, fade, look, page, say, Segments } from "atlas-sdk";
import { type JSX, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import type { Codeless } from "./codeless";
import { format, type Holder, split, written } from "./fill";
import { alive } from "./store";

type Kind = "line" | "lines" | "date" | "options" | "many";
const TYPES: Record<Kind, string | undefined> = { line: undefined, lines: "multiline", date: "date", options: undefined, many: "many" };
/** 能改的只有这几样，别的没什么好改。 */
const CAN = ["argument", "date", "time", "snippet"];

/** 光标停着的、能改的那一块。 */
export const tuned = (text: Codeless) => {
  const mark = text.at();
  const holder = mark && split(mark.code)[0];
  return mark && typeof holder === "object" && CAN.includes(holder.name) ? { mark, holder } : undefined;
};

export function Knobs(props: { text: Codeless; /** 正在改的片段，不能放进它自己。 */ id?: string }) {
  const at = () => tuned(props.text);
  const change = (part: Record<string, string | undefined>) => {
    const now = at();
    if (!now) return;
    const args = Object.fromEntries(Object.entries({ ...now.holder.args, ...part }).filter((one): one is [string, string] => one[1] !== undefined));
    props.text.swap(now.mark, written({ ...now.holder, args }));
  };
  return (
    <If when={at()}>
      {(now) => (
        <View testID="knobs" style={{ marginHorizontal: 32, marginTop: 8, paddingVertical: 10, paddingHorizontal: 12, gap: 8, borderRadius: 10, backgroundColor: page().water }}>
          {now().holder.name === "argument" ? <Blank holder={now().holder} change={change} /> : now().holder.name === "snippet" ? <Other id={props.id} holder={now().holder} change={change} /> : <When holder={now().holder} change={change} />}
        </View>
      )}
    </If>
  );
}

interface KnobProps {
  holder: Holder;
  change: (part: Record<string, string | undefined>) => void;
}
const Line = (props: { label: string; children?: JSX.Element }) => (
  <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
    <Text style={{ width: 52, fontSize: 12, color: page().sub }}>{props.label}</Text>
    {props.children}
  </View>
);
const Short = (props: { testID: string; label: string; hint?: string; value: string; onChange: (value: string) => void }) => (
  <Input
    testID={props.testID} autoCorrect={false} autoCapitalize="none" accessibilityLabel={props.label} placeholder={props.hint} value={props.value} onChange={({ value }) => props.onChange(value)}
    style={{ flex: 1, minWidth: 120, height: 26, paddingHorizontal: 9, borderRadius: 7, fontSize: 13, color: page().text, placeholderColor: page().sub, backgroundColor: page().selected }}
  />
);

function Blank(props: KnobProps) {
  const args = () => props.holder.args;
  const kind = (): Kind => (args().options !== undefined ? (args().type === "many" ? "many" : "options") : args().type === "multiline" ? "lines" : args().type === "date" ? "date" : "line");
  const picks = () => kind() === "options" || kind() === "many";
  return (
    <>
      <Line label={say("需要填写", "Ask for")}>
        <Short testID="knob-name" label={say("字段名称", "Field name")} hint={say("例如“称呼”", "Such as “Name”")} value={args().name ?? ""} onChange={(name) => props.change({ name })} />
      </Line>
      <Line label={say("填写方式", "Type")}>
        <Segments
          label={say("填写方式", "Type")} value={kind()}
          options={[{ value: "line", title: say("单行", "Line") }, { value: "lines", title: say("多行", "Lines") }, { value: "date", title: say("日期", "Date") }, { value: "options", title: say("单选", "One of") }, { value: "many", title: say("多选", "Any of") }]}
          onChange={(next) => props.change({ type: TYPES[next], options: next === "options" || next === "many" ? (args().options ?? say("甲, 乙", "A, B")) : undefined })}
        />
      </Line>
      <If when={picks()}>
        <Line label={say("选项", "Choices")}><Short testID="knob-options" label={say("选项", "Choices")} hint={say("用逗号分隔", "Separate with commas")} value={args().options ?? ""} onChange={(options) => props.change({ options })} /></Line>
      </If>
      <Line label={say("默认值", "Default")}>
        <Short testID="knob-default" label={say("默认值", "Default")} hint={say("留空则每次询问", "Leave empty to always ask")} value={args().default ?? ""} onChange={(value) => props.change({ default: value || undefined })} />
      </Line>
    </>
  );
}

function When(props: KnobProps) {
  const time = () => props.holder.name === "time";
  const offsets = () => time()
    ? [["", say("现在", "Now")], ["+30m", say("半小时后", "In 30 min")], ["+1h", say("一小时后", "In an hour")]]
    : [["", say("今天", "Today")], ["-1d", say("昨天", "Yesterday")], ["+1d", say("明天", "Tomorrow")], ["+7d", say("一周后", "In a week")], ["+1M", say("一个月后", "In a month")]];
  const formats = () => (time() ? [look().chinese ? "HH:mm" : "h:mm a", "HH:mm:ss"] : [look().chinese ? "yyyy年M月d日" : "MMM d, yyyy", "yyyy-MM-dd", look().chinese ? "M月d日" : "MMM d", "EEEE"]);
  return (
    <>
      <Line label={time() ? say("时间", "When") : say("日期", "Day")}>
        <Segments label={say("时间", "When")} value={props.holder.args.offset ?? ""} options={offsets().map(([value, title]) => ({ value: value!, title: title! }))} onChange={(offset) => props.change({ offset: offset || undefined })} />
      </Line>
      <Line label={say("格式", "Format")}>
        <Segments label={say("格式", "Format")} value={props.holder.args.format ?? formats()[0]!} options={formats().map((value) => ({ value, title: format(new Date(), value, look().chinese) }))} onChange={(next) => props.change({ format: next === formats()[0] ? undefined : next })} />
      </Line>
    </>
  );
}

const SHOWN = 6;
function Other(props: KnobProps & { id?: string }) {
  const text = signal("");
  const list = () => alive().filter((s) => s.id !== props.id && s.name && !s.name.includes('"') && s.name.toLowerCase().includes(text().trim().toLowerCase())).slice(0, SHOWN);
  return (
    <>
      <Line label={say("片段", "Snippet")}><Short testID="knob-snippet" label={say("搜索片段", "Search snippets")} hint={say("输入名称搜索", "Type a name to search")} value={text()} onChange={text.set} /></Line>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        <Each of={list()} key={(s) => s.id}>{(s) => <Act title={s().name} on={props.holder.args.name === s().name} onPress={() => props.change({ name: s().name })} />}</Each>
        <If when={!list().length}><Text style={{ fontSize: 12, color: fade(page().text, 0.7) }}>{say("没有使用此名称的片段", "No snippet with that name")}</Text></If>
      </View>
    </>
  );
}
