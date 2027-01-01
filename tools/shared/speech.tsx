// 选说的是哪种语言。
import { Choices, Field, say, speech } from "atlas-sdk";
import { resource } from "nsh";

/** `auto` 是自己听出来。 */
export function SpeechLanguage(props: { value: string; auto?: boolean; onChange: (id: string) => void }) {
  const all = resource(speech.languages);
  const first = ["zh-CN", "en-US", "yue-CN", "zh-TW", "ja-JP", "ko-KR"];
  const sorted = () => {
    const list = all() ?? (props.value ? [{ id: props.value, name: props.value }] : []);
    return [...list.filter((l) => first.includes(l.id)).sort((a, b) => first.indexOf(a.id) - first.indexOf(b.id)), ...list.filter((l) => !first.includes(l.id))];
  };
  return (
    <Field label={say("语音语言", "Spoken language")}>
      <Choices label={say("语音语言", "Spoken language")} value={props.value} options={[...(props.auto ? [{ value: "", title: say("自动检测", "Detect automatically") }] : []), ...sorted().map((l) => ({ value: l.id, title: l.name }))]} onChange={props.onChange} />
    </Field>
  );
}
