import { colors, Form, say, setChrome, Toggle, tool } from "atlas-sdk";
import { Text } from "nsh";
import { live } from "../shared/live";

const peek = live("dockpeek", { on: true as boolean });
function Setup() {
  setChrome({ search: false, title: say("程序坞预览", "Dock previews") });
  return (
    <Form>
      <Toggle label={say("开着", "On")} value={peek.now().on} onChange={(on) => peek.change({ on })} />
      <Text style={{ fontSize: 13, lineHeight: 21, color: colors().sub }}>
        {say("把鼠标停在程序坞的应用图标上，上面会出现它的窗口，点一个就切过去。给了录屏权限才有小图，没给就显示图标和标题。", "Rest the pointer on an app in the Dock and its windows appear above. Click one to switch to it. Thumbnails need the screen recording permission. Without it you see icons and titles.")}
      </Text>
    </Form>
  );
}
tool({ setup: { view: () => <Setup /> } }, () => void peek.start());
