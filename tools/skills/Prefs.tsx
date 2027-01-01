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
    <SettingRow title={here.nameOf(props.path)} note={`${props.what ? `${props.what}${say("，", ", ")}` : ""}${short(props.path, home())}${scan()?.lost.includes(props.path) ? say("，目前找不到", ", not found") : ""}`}>
      <Act bare={mac} symbol="minus.circle" title={say(`移除 ${here.nameOf(props.path)}`, `Remove ${here.nameOf(props.path)}`)} onPress={() => perform(props.drop)} />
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
        <Foot note={say("项目中也可以有技能和 MCP。只读取你添加的项目，不会自动搜索磁盘。", "Projects can have their own skills and MCP servers. Only the ones you add are read. Your disk isn’t searched.")}>
          <Act symbol="plus" title={say("添加项目…", "Add project…")} onPress={() => perform(addFolder)} />
        </Foot>
      </SettingGroup>
      <SettingGroup title={say("其他配置文件夹", "Other config folders")}>
        <Each of={extra()} key={(one) => one.path}>{(one) => <Folder path={one().path} what={one().agent === "claude" ? "Claude Code" : "Codex"} drop={() => dropExtra(one().path)} />}</Each>
        <Foot note={say("默认位置无需添加。如果你在终端里用 CLAUDE_CONFIG_DIR 或 CODEX_HOME 更改过位置，Atlas 无法读取该设置，请在这里选择文件夹。", "The usual places are already covered. If you moved them in your terminal with CLAUDE_CONFIG_DIR or CODEX_HOME, Atlas can’t see that, so choose the folder here.")}>
          <Act symbol="plus" title={say("添加 Claude Code 文件夹…", "Add Claude Code folder…")} onPress={() => perform(() => addExtra("claude"))} />
          <Act symbol="plus" title={say("添加 Codex 文件夹…", "Add Codex folder…")} onPress={() => perform(() => addExtra("codex"))} />
        </Foot>
      </SettingGroup>
    </SettingsPage>
  );
}
