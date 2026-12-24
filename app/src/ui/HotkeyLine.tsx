// 一条命令和它的快捷键。工具卡和设置窗口都用。
import { Tools } from "atlas-native";
import { type JSX } from "nsh";
import { ShortcutInput } from "nsh/base";
import { t } from "nsh/i18n";
import { hotkeyProblem } from "../hotkeys";
import type { Colors } from "../theme";
import { type Command, refreshTools } from "../tools";
import { Line } from "./parts";

export function HotkeyLine(props: { tool: string; command: Command; colors: Colors; children?: JSX.Element }) {
  return (
    <Line colors={props.colors} title={props.command.title} note={hotkeyProblem(props.command.id)}>
      <ShortcutInput
        accessibilityLabel={t("card.hotkey", { name: props.command.title })}
        placeholder={t("shortcut.record")}
        value={props.command.hotkey ?? ""}
        onChange={({ value }) => {
          Tools.setHotkey(props.tool, props.command.id.slice(props.tool.length + 1), value);
          refreshTools();
        }}
        class="text-sm focus:border-2 focus:border-blue-600"
        style={{ height: 28, minWidth: 90, paddingHorizontal: 10, borderRadius: 8, justifyContent: "center", backgroundColor: props.colors.shore }}
      />
      {props.children}
    </Line>
  );
}
