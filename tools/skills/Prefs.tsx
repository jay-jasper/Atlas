// 设置：看哪些项目，配置文件夹有没有放在别处。
import { Act, page, perform, say, SettingGroup, SettingRow, SettingsPage } from "atlas-sdk";
import { type JSX, platform, Text, View } from "nsh";
import { here } from "../shared/paths";
import { short } from "./model";
import { addExtra, addFolder, dropExtra, dropFolder, extra, folders, scan } from "./store";

const mac = platform.os === "macos";
export function Prefs() {
  const home = () => scan()?.home ?? "";
  const Folder = (props: { path: string; what?: string; drop: () => unknown }) => (
    <SettingRow title={here.nameOf(props.path)} note={`${props.what ? `${props.what}${say("，", ", ")}` : ""}${short(props.path, home())}${scan()?.lost.includes(props.path) ? say("，现在找不到", ", not found right now") : ""}`}>
      <Act bare={mac} symbol="minus.circle" title={say(`不看 ${here.nameOf(props.path)}`, `Stop showing ${here.nameOf(props.path)}`)} onPress={() => perform(props.drop)} />
    </SettingRow>
  );
  const Foot = (props: { note: string; children?: JSX.Element }) => (
    <View style={{ paddingVertical: 12, gap: 10 }}>
      <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{props.note}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{props.children}</View>
    </View>
  );
  return (
    <SettingsPage>
      <SettingGroup title={say("项目", "Projects")}>
        <Each of={folders()} key={(path) => path}>{(path) => <Folder path={path()} drop={() => dropFolder(path())} />}</Each>
        <Foot note={say("项目里也能放技能和 MCP。加进来的才看，不会自己去硬盘里找。", "Projects can have their own skills and MCP servers. Only the ones you add are read. Your disk isn’t searched.")}>
          <Act symbol="plus" title={say("加一个项目", "Add a project")} onPress={() => perform(addFolder)} />
        </Foot>
      </SettingGroup>
      <SettingGroup title={say("别的配置文件夹", "Other config folders")}>
        <Each of={extra()} key={(one) => one.path}>{(one) => <Folder path={one().path} what={one().agent === "claude" ? "Claude Code" : "Codex"} drop={() => dropExtra(one().path)} />}</Each>
        <Foot note={say("平时的位置不用加。你在终端里用 CLAUDE_CONFIG_DIR 或 CODEX_HOME 换过地方的话，Atlas 看不到那个设定，要在这里选一下。", "The usual places are already covered. If you moved them in your terminal with CLAUDE_CONFIG_DIR or CODEX_HOME, Atlas can’t see that, so pick the folder here.")}>
          <Act symbol="plus" title={say("Claude Code 的", "For Claude Code")} onPress={() => perform(() => addExtra("claude"))} />
          <Act symbol="plus" title={say("Codex 的", "For Codex")} onPress={() => perform(() => addExtra("codex"))} />
        </Foot>
      </SettingGroup>
    </SettingsPage>
  );
}
