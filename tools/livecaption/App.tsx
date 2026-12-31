import { audio, captions, Choices, closePanel, Field, Form, look, say, setChrome, toast, tool, why } from "atlas-sdk";
import { resource } from "nsh";
import { LANGUAGES } from "../shared/languages";
import { saved } from "../shared/saved";
import { SpeechLanguage } from "../shared/speech";

const options = saved("options", { source: "system", language: "", to: "auto", size: 22 });
const now = () => {
  const o = options();
  const mine = look().chinese ? "zh-Hans" : "en";
  return { ...o, language: o.language || (look().chinese ? "en-US" : "zh-CN"), to: o.to === "auto" ? mine : o.to };
};
let strip: ReturnType<typeof captions.open> | undefined;
let through = false;
/** 正听着哪里、什么语言。这两样换了要重新听，别的当场换。 */
let hearing = "";
const key = () => `${now().source} ${now().language}`;
async function start(): Promise<void> {
  const { source, language, to, size } = now();
  hearing = key();
  const mine = captions.open({ from: source, language }, { to, size, through }, (reason) => {
    if (strip !== mine) return;
    strip = undefined;
    toast(why(reason), true);
  });
  strip = mine;
  await mine.catch((error: unknown) => { if (strip === mine) strip = undefined; throw error; });
}
async function stop(): Promise<void> {
  const old = strip;
  strip = undefined;
  (await old?.catch(() => undefined))?.();
}
function Setup() {
  setChrome({ search: false, title: say("实时字幕设置", "Live caption settings") });
  const apps = resource(() => audio.apps().then((all) => all.filter((one) => one.playing)));
  const change = async (next: Partial<ReturnType<typeof options>>) => {
    await options.set({ ...options(), ...next });
    if (!strip) return;
    if (hearing === key()) await (await strip).set({ to: now().to, size: now().size });
    else {
      await stop();
      await start();
    }
  };
  const known = () => [{ value: "system", title: say("电脑里的所有声音", "All computer audio") }, { value: "mic", title: say("麦克风", "Microphone") }, ...(apps() ?? []).map((a) => ({ value: a.id, title: a.name }))];
  return (
    <Form>
      <Field label={say("听什么", "Listen to")} note={say("正在播放的应用会列在这里", "Apps that are playing sound are listed here")}>
        <Choices label={say("听什么", "Listen to")} value={options().source} options={known().some((k) => k.value === options().source) ? known() : [...known(), { value: options().source, title: options().source }]} onChange={(source) => void change({ source })} />
      </Field>
      <SpeechLanguage value={now().language} onChange={(language) => void change({ language })} />
      <Field label={say("下面一行翻成", "Translate to")}>
        <Choices label={say("下面一行翻成", "Translate to")} value={now().to} options={[{ value: "", title: say("不翻译", "Don’t translate") }, ...LANGUAGES]} onChange={(to) => void change({ to })} />
      </Field>
      <Field label={say("字多大", "Text size")}>
        <Choices label={say("字多大", "Text size")} value={String(options().size)} options={[["17", say("小", "Small")], ["22", say("中", "Medium")], ["30", say("大", "Large")]].map(([value, title]) => ({ value: value!, title: title! }))} onChange={(size) => void change({ size: Number(size) })} />
      </Field>
    </Form>
  );
}
tool({
  toggle: {
    async run() {
      if (strip) return stop();
      await options.ready;
      through = false;
      closePanel();
      await start();
    },
  },
  through: {
    async run() {
      if (!strip) return toast(say("字幕没有开着", "Captions aren’t on"), true);
      through = !through;
      await (await strip).set({ through });
      toast(through ? say("鼠标能穿过字幕了，再按一次恢复", "Clicks now pass through. Run it again to undo") : say("字幕又能拖了", "You can drag the captions again"));
    },
  },
  setup: { view: () => <Setup /> },
});
