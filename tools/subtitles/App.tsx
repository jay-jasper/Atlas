import { Choices, colors, Field, program, say, TextField, tool } from "atlas-sdk";
import { signal, Text, View } from "nsh";
import { Files } from "../shared/files";
import { LANGUAGES } from "../shared/languages";

interface Info {
  format: string;
  count: number;
  note: string;
  first: string[];
}
function Make(props: { given?: string[] }) {
  const info = signal<Info | null>(null);
  const problem = signal("");
  const shift = signal("");
  const speed = signal("1");
  const format = signal("");
  const to = signal("");
  const open = async ([path]: string[]) => {
    info.set(null);
    problem.set("");
    if (!path) return;
    try {
      info.set(await program.json<Info>("subtitles", ["open", path]));
    } catch (error) {
      problem.set((error as Error).message);
    }
  };
  const seconds = () => (shift().trim() ? Number(shift().replace("−", "-")) : 0);
  const pick = (label: string, value: string, all: { value: string; title: string }[], onChange: (v: string) => void) => (
    <Field label={label}><Choices label={label} value={value} options={all} onChange={onChange} /></Field>
  );
  const rates: [string, string][] = [["1", say("不变", "Unchanged")], [String(23.976 / 25), "25 → 23.976"], [String(25 / 23.976), "23.976 → 25"], [String(24 / 25), "25 → 24"], [String(25 / 24), "24 → 25"], [String(23.976 / 24), "24 → 23.976"], [String(24 / 23.976), "23.976 → 24"]];
  return (
    <Files
      program="subtitles"
      given={props.given}
      title={say("字幕工具", "Subtitles")}
      types={["srt", "ass", "ssa", "vtt"]}
      hint={say("把字幕文件拖进来，乱码的也行，会自己认编码", "Drop subtitle files here. The text encoding is detected for you")}
      go={(n) => (n > 1 ? say(`改 ${n} 个`, `Convert ${n}`) : say("存成新文件", "Save as a new file"))}
      problem={() => (Number.isFinite(seconds()) ? "" : say("秒数写成 1.5 或 -2 这样", "Write the seconds like 1.5 or -2"))}
      options={() => ({ shift: seconds(), speed: Number(speed()), format: format(), to: to() })}
      onFiles={(paths) => void open(paths)}
    >
      <If when={problem()}><Text style={{ fontSize: 13, color: colors().text }}>{problem()}</Text></If>
      <If when={info()}>
        {(now) => (
          <View style={{ gap: 4 }}>
            <Text style={{ fontSize: 13, color: colors().text }}>{say(`${now().format.toUpperCase()}，${now().count} 条`, `${now().format.toUpperCase()}, ${now().count} lines`)}</Text>
            <If when={now().note}><Text style={{ fontSize: 13, color: colors().text }}>{now().note}</Text></If>
            <Each of={now().first}>{(line) => <Text style={{ fontSize: 12, numberOfLines: 1, color: colors().sub }}>{line()}</Text>}</Each>
          </View>
        )}
      </If>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 16 }}>
        <View style={{ width: 170 }}><TextField testID="shift" label={say("推后几秒，提前写负数", "Delay in seconds, or minus")} value={shift()} onChange={(v) => shift.set(v)} placeholder="0" /></View>
        {pick(say("越往后越对不上，改帧率", "Drifts? Change frame rate"), speed(), rates.map(([value, title]) => ({ value, title })), (v) => speed.set(v))}
        {pick(say("存成", "Save as"), format(), [{ value: "", title: say("原来的格式", "Same format") }, ...["srt", "ass", "vtt"].map((v) => ({ value: v, title: v.toUpperCase() })), { value: "txt", title: say("只要文字", "Text only") }], (v) => format.set(v))}
        {pick(say("每条下面加译文", "Add a translation below"), to(), [{ value: "", title: say("不加", "None") }, ...LANGUAGES], (v) => to.set(v))}
      </View>
    </Files>
  );
}
tool({ make: { view: (input) => <Make given={input.files} /> } });
