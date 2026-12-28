import { Choices, Field, Form, program, say, setChrome, toast, Toggle, tool } from "atlas-sdk";
import { resource } from "nsh";
import { AppList } from "../shared/AppList";
import { live } from "../shared/live";

const scroll = live("scroll", { on: true as boolean, smooth: true as boolean, speed: 60, natural: {} as Record<string, boolean>, skip: [] as string[] });
function Setup() {
  setChrome({ search: false, title: say("平滑滚动", "Smooth scrolling") });
  const mice = resource(() => program.json<{ key: string; name: string }[]>("scroll", ["mice"]));
  const way = (key: string) => (scroll.now().natural[key] === undefined ? "system" : scroll.now().natural[key] ? "natural" : "classic");
  return (
    <Form>
      <Toggle label={say("开着", "On")} note={say("只管普通鼠标的滚轮，触控板和妙控鼠标不受影响", "Only affects ordinary mouse wheels, not trackpads or Magic Mouse")} value={scroll.now().on} onChange={(on) => scroll.change({ on })} />
      <Toggle label={say("滚得顺滑", "Scroll smoothly")} note={say("关掉就只管方向", "When off, only the direction below applies")} value={scroll.now().smooth} onChange={(smooth) => scroll.change({ smooth })} />
      <Field label={say("滚一格走多远", "Distance per notch")}>
        <Choices label={say("滚一格走多远", "Distance per notch")} value={String(scroll.now().speed)} options={[{ value: "35", title: say("近", "Short") }, { value: "60", title: say("中", "Medium") }, { value: "100", title: say("远", "Long") }]} onChange={(speed) => void scroll.change({ speed: Number(speed) })} />
      </Field>
      <Each of={mice() ?? []}>
        {(mouse) => (
          <Field label={say(`${mouse().name} 的方向`, `Direction for ${mouse().name}`)}>
            <Choices
              label={say(`${mouse().name} 的方向`, `Direction for ${mouse().name}`)}
              value={way(mouse().key)}
              options={[{ value: "system", title: say("和系统设置一样", "Same as System Settings") }, { value: "natural", title: say("自然，内容跟着手指走", "Natural, content follows your finger") }, { value: "classic", title: say("传统，像 Windows", "Classic, like Windows") }]}
              onChange={(value) => {
                const { [mouse().key]: _, ...rest } = scroll.now().natural;
                void scroll.change({ natural: value === "system" ? rest : { ...rest, [mouse().key]: value === "natural" } });
              }}
            />
          </Field>
        )}
      </Each>
      <AppList program="scroll" label={say("在这些应用里不管滚轮", "Leave the wheel alone in these apps")} value={scroll.now().skip} onChange={(skip) => void scroll.change({ skip })} />
    </Form>
  );
}
tool({
  setup: { view: () => <Setup /> },
  toggle: {
    async run() {
      await scroll.change({ on: !scroll.now().on });
      toast(scroll.now().on ? say("平滑滚动继续了", "Smooth scrolling is on") : say("平滑滚动暂停了", "Smooth scrolling is paused"));
    },
  },
}, () => void scroll.start());
