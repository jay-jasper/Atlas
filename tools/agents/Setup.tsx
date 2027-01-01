// 连接 Claude Code 和 Codex：在它们的设置里加、更新、去掉我们那几行，都由用户点。
import { type AgentKind, type AgentLink, agents, Button, colors, say, setChrome, toast } from "atlas-sdk";
import { resource, Scroll, signal, Text, View } from "nsh";
import { nameOf } from "./sessions";

function note(who: AgentKind, link: AgentLink | undefined, error: Error | undefined): string {
  if (error) return String(error.message);
  if (!link) return "";
  const { on, old } = link;
  if (!link.installed) return say("未安装", "Not installed");
  if (old) return who === "codex" ? say("需要更新，更新后可识别按 Esc 停止的会话。更新后 Codex 会再次询问是否信任，请选择信任", "Needs an update so it can tell when you press Esc to stop. Codex will then ask again whether to trust it. Choose to trust it") : say("需要更新，更新后可识别出错、命令失败和按 Esc 停止的会话", "Needs an update so it can tell when a turn fails, a command fails or you press Esc to stop");
  if (on && who === "codex") return say("已连接。首次运行时 Codex 会询问是否信任，请选择信任", "Connected. The first time it runs, Codex asks whether to trust it. Choose to trust it");
  if (who === "claude" && !link.version) return on ? say("已连接。无法识别 Claude Code 的版本，可能无法显示出错和按 Esc 停止的状态", "Connected. Claude Code’s version couldn’t be identified, so errors and stopping with Esc may not show up") : say("未连接。无法识别 Claude Code 的版本，连接时只会添加所有版本都支持的设置", "Not connected. Claude Code’s version couldn’t be identified, so only settings that every version supports will be added");
  return on ? say("已连接", "Connected") : say("未连接", "Not connected");
}
export function Setup() {
  const round = signal(0);
  const load = (who: AgentKind) => resource(round, () => agents.look(who));
  const links = { claude: load("claude"), codex: load("codex") };
  setChrome({ search: false, title: say("连接 AI 会话", "Connect AI sessions") });
  const flip = async (who: AgentKind, on: boolean, again = false) => {
    await (on ? agents.connect(who) : agents.disconnect(who));
    round.update((n) => n + 1);
    toast(again ? say("已更新，将在新会话中生效", "Updated. New sessions will use it") : on ? say("已连接，新会话将显示在列表中", "Connected. New sessions will appear in the list") : say("已断开连接，设置已还原", "Disconnected. Your settings are back to how they were"));
  };
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ padding: 20, gap: 20 }}>
        <Text style={{ fontSize: 13, lineHeight: 20, color: colors().sub }}>{say("连接时会在对应应用的设置中添加几行，使其在开始、等待你和完成时通知 Atlas。仅记录会话编号、文件夹、状态和所在终端，不读取对话内容，也不会替你批准操作。更改前会先备份。", "Connecting adds a few lines to that app’s settings so it tells Atlas when it starts, waits for you or finishes. Only the session ID, folder, state and terminal are recorded. Your conversations are never read, and nothing is approved for you. A backup is made first.")}</Text>
        <Each of={["claude", "codex"] as AgentKind[]}>
          {(who) => {
            const link = () => links[who()]();
            return (
              <View style={{ gap: 6 }}>
                <Text style={{ fontSize: 15, fontWeight: 600, color: colors().text }}>{nameOf(who())}</Text>
                <Text style={{ fontSize: 13, lineHeight: 19, color: colors().sub }}>{note(who(), link(), links[who()].error() as Error | undefined)}</Text>
                <If when={link()?.installed}>
                  <View style={{ flexDirection: "row", gap: 8 }}>
                    <If when={link()?.old}><Button title={say("更新", "Update")} onPress={() => void flip(who(), true, true).catch((error: Error) => toast(error.message, true))} /></If>
                    <Button title={link()?.on ? say("断开连接", "Disconnect") : say("连接", "Connect")} onPress={() => void flip(who(), !link()?.on).catch((error: Error) => toast(error.message, true))} />
                  </View>
                </If>
              </View>
            );
          }}
        </Each>
      </View>
    </Scroll>
  );
}
