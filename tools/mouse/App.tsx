import { Choices, colors, Field, Form, program, say, setChrome, toast, Toggle, tool } from "atlas-sdk";
import { resource, Text } from "nsh";
import { AppList } from "../shared/AppList";
import { live } from "../shared/live";

const mouse = live("mouse", { on: true as boolean, buttons: { "2": "none", "3": "back", "4": "forward" } as Record<string, string>, linear: false as boolean, skip: [] as string[] });
const ACTIONS = () => [
  { value: "none", title: say("不管它", "Leave alone") }, { value: "back", title: say("后退", "Back") }, { value: "forward", title: say("前进", "Forward") },
  { value: "drag", title: say("按住拖动切换桌面", "Hold and drag to switch desktops") }, { value: "windows", title: say("看所有窗口", "Show all windows") },
  { value: "app", title: say("看这个应用的窗口", "Show this app’s windows") }, { value: "left", title: say("左边的桌面", "Desktop to the left") }, { value: "right", title: say("右边的桌面", "Desktop to the right") },
  { value: "copy", title: say("复制", "Copy") }, { value: "paste", title: say("粘贴", "Paste") }, { value: "close", title: say("关闭标签或窗口", "Close tab or window") },
];
function Setup() {
  setChrome({ search: false, title: say("鼠标增强", "Mouse") });
  const names = resource(() => program.json<string[]>("mouse", ["mice"]));
  const buttons = [["2", say("中键", "Middle button")], ["3", say("侧键，靠后的", "Side button, rear")], ["4", say("侧键，靠前的", "Side button, front")]] as const;
  return (
    <Form>
      <Text style={{ fontSize: 13, color: colors().sub }}>{names()?.length ? say(`接着：${names()!.join("、")}`, `Connected: ${names()!.join(", ")}`) : say("现在没有接普通鼠标。触控板和妙控鼠标不受影响", "No ordinary mouse is connected. Trackpads and Magic Mouse aren’t affected")}</Text>
      <Toggle label={say("开着", "On")} value={mouse.now().on} onChange={(on) => mouse.change({ on })} />
      <Each of={[...buttons]}>
        {(button) => (
          <Field label={button()[1]}>
            <Choices label={button()[1]} value={mouse.now().buttons[button()[0]] ?? "none"} options={ACTIONS()} onChange={(value) => void mouse.change({ buttons: { ...mouse.now().buttons, [button()[0]]: value } })} />
          </Field>
        )}
      </Each>
      <Toggle label={say("关掉指针加速度", "Turn off pointer acceleration")} note={say("手移多远，指针就移多远。只改普通鼠标，关掉这个工具就改回来", "The pointer moves exactly as far as your hand. Only affects ordinary mice, and goes back when you turn this tool off")} value={mouse.now().linear} onChange={(linear) => mouse.change({ linear })} />
      <AppList program="mouse" label={say("在这些应用里不管按键", "Leave buttons alone in these apps")} value={mouse.now().skip} onChange={(skip) => void mouse.change({ skip })} />
    </Form>
  );
}
tool({
  setup: { view: () => <Setup /> },
  toggle: {
    async run() {
      await mouse.change({ on: !mouse.now().on });
      toast(mouse.now().on ? say("鼠标增强继续了", "Mouse is on") : say("鼠标增强暂停了", "Mouse is paused"));
    },
  },
}, () => void mouse.start());
