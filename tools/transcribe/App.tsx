import { Choices, Field, say, TextField, tool } from "atlas-sdk";
import { View } from "nsh";
import { Files } from "../shared/files";
import { saved } from "../shared/saved";
import { SpeechLanguage } from "../shared/speech";

const options = saved("options", { language: "", format: "txt", hints: "" });
function Make(props: { given?: string[] }) {
  const change = (next: Partial<ReturnType<typeof options>>) => void options.set({ ...options(), ...next });
  return (
    <Files
      program="transcribe"
      given={props.given}
      title={say("音频转写", "Transcribe")}
      types={["mp3", "m4a", "wav", "aac", "aiff", "caf", "flac", "mp4", "mov", "m4v"]}
      hint={say("把录音或视频拖进来，全在这台电脑上转成文字", "Drop audio or video here. It’s transcribed on this Mac")}
      go={(n) => (n > 1 ? say(`转写 ${n} 个`, `Transcribe ${n}`) : say("转成文字", "Transcribe"))}
      options={() => ({ language: options().language, format: options().format, hints: options().hints.split(/[,，、\n]/).map((s) => s.trim()).filter(Boolean) })}
    >
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 16 }}>
        <SpeechLanguage program="transcribe" auto value={options().language} onChange={(language) => change({ language })} />
        <Field label={say("存成", "Save as")}>
          <Choices label={say("存成", "Save as")} value={options().format} options={[{ value: "txt", title: say("文字 TXT", "Text (TXT)") }, { value: "srt", title: say("字幕 SRT", "Subtitles (SRT)") }, { value: "md", title: say("带时间的 Markdown", "Markdown with times") }]} onChange={(format) => change({ format })} />
        </Field>
      </View>
      <TextField testID="hints" label={say("会出现的人名、术语", "Names and terms to expect")} value={options().hints} onChange={(hints) => change({ hints })} placeholder={say("用逗号隔开，可以不填", "Separate with commas. Optional")} />
    </Files>
  );
}
tool({ make: { view: (input) => <Make given={input.files} /> } });
