import { audio, Choices, Field, Form, say, setChrome, tool } from "atlas-sdk";
import { cleanup, resource } from "nsh";
import { OFFLINE } from "../shared/languages";
import { Download, gate, hearing, SPEECH, WINDOWS } from "../shared/models";
import { SpeechLanguage } from "../shared/speech";
import { keepBar, pick, sizes } from "./bar";
import { change, now, options, pass, toggle } from "./live";

function Setup() {
  setChrome({ search: false, title: say("实时字幕设置", "Live caption settings") });
  const apps = resource(() => audio.apps().then((all) => all.filter((one) => one.playing)));
  const known = () => [{ value: "system", title: say("电脑的所有声音", "All computer audio") }, { value: "mic", title: say("麦克风", "Microphone") }, ...(apps() ?? []).map((a) => ({ value: a.id, title: a.name }))];
  // 打开设置就能先下载好，不用等到要看字幕时
  const model = gate();
  if (WINDOWS) void model.run(SPEECH, hearing).catch(() => {});
  cleanup(model.stop);
  return (
    <Form>
      <Download panel of={model} />
      <Field label={say("声音来源", "Audio source")} note={say("正在播放声音的应用会显示在列表中", "Apps that are playing sound appear in this list")}>
        <Choices label={say("声音来源", "Audio source")} value={options().source} options={known().some((k) => k.value === options().source) ? known() : [...known(), { value: options().source, title: options().source }]} onChange={(source) => void change({ source })} />
      </Field>
      <SpeechLanguage value={now().language} onChange={(language) => void change({ language })} />
      <Field label={say("译文语言", "Translate to")} note={WINDOWS ? say("目前只支持中文和英文互译。首次翻译时会询问是否下载翻译模型（约 80–120 MB）", "Only Chinese and English can be translated for now. The first time, you’re asked to download a translation model (about 80–120 MB)") : undefined}>
        <Choices label={say("译文语言", "Translate to")} value={now().to} options={[{ value: "", title: say("不翻译", "Don’t translate") }, ...OFFLINE]} onChange={(to) => void change({ to })} />
      </Field>
      <Field label={say("文字大小", "Text size")}>
        <Choices label={say("文字大小", "Text size")} value={String(options().size)} options={sizes()} onChange={(size) => void change({ size: Number(size) })} />
      </Field>
    </Form>
  );
}
tool({ toggle: { run: toggle }, through: { run: pass }, setup: { view: () => <Setup /> }, pick: { run: (input) => pick(input.text ?? "") } }, keepBar);
