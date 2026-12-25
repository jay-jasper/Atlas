// 一条命令和它的快捷键。工具卡和设置窗口都用。
import { Tools } from "atlas-native";
import { type JSX } from "nsh";
import { t } from "nsh/i18n";
import { hotkeyProblem } from "../hotkeys";
import type { Colors } from "../theme";
import { type Command, refreshTools } from "../tools";
import { KeyField, Line } from "./parts";

export function HotkeyLine(props: { tool: string; command: Command; colors: Colors; children?: JSX.Element }) {
  return (
    <Line colors={props.colors} title={props.command.title} note={hotkeyProblem(props.command.id)}>
      <KeyField
        colors={props.colors}
        label={t("card.hotkey", { name: props.command.title })}
        value={props.command.hotkey ?? ""}
        onChange={(keys) => {
          Tools.setHotkey(props.tool, props.command.id.slice(props.tool.length + 1), keys);
          refreshTools();
        }}
      />
      {props.children}
    </Line>
  );
}
