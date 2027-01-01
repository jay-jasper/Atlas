// 表里的一格，和提醒的颜色。技能画圆点，意思在图例里；MCP 只有开和关，直接写字。旁白念的都是字。
import { accent, fade, look, page, say } from "atlas-sdk";
import { Text, View } from "nsh";
import type { Cell, Column, Level, Row } from "./model";
import { agentName } from "./model";

export const columnName = (column: Column) => (column === "shared" ? say("共用文件夹", "Shared folder") : agentName(column));
/** 窄的表头用。 */
export const columnShort = (column: Column) => (column === "shared" ? say("共用", "Shared") : column === "claude" ? "Claude" : agentName(column));
export const levelColor = (level: Level) => (level === "note" ? page().sub : look().dark ? (level === "bad" ? "#FF8A80" : "#F2A65A") : level === "bad" ? "#B3261E" : "#955000");

export function meaning(cell: Cell, kind: Row["kind"], column: Column): string {
  switch (cell) {
    case "own": return column === "shared" ? say("在共用文件夹里", "In the shared folder") : say("在自己的文件夹里", "In its own folder");
    case "shared": return say("从共用或其他助手的文件夹读取", "Read from a shared folder or another agent’s");
    case "maybe": return say("可能会读取，官方文档未说明", "May read it, but the docs don’t say");
    case "on": return say("已启用", "On");
    case "unknown": return say("已写在设置中，是否启用请在 Grok Build 中查看", "In its settings. Check in Grok Build whether it’s on.");
    case "off": return say("已停用", "Off");
    case "broken": return say("已损坏", "Broken");
    case "wrong": return say("设置有错，会被跳过", "Skipped because of a mistake in its settings");
    default: return kind === "skill" ? say("未安装", "Not installed") : say("未设置", "Not set up");
  }
}
/** 实心、空心，或者一两个字。 */
export function Dot(props: { cell: Cell }) {
  const word = () => ({ on: say("已启用", "On"), unknown: say("已设置", "Set"), maybe: "?", off: say("已停用", "Off"), broken: say("已损坏", "Broken"), wrong: say("有错", "Error") })[props.cell as "off"];
  const full = () => props.cell === "own";
  const ink = () => (props.cell === "on" ? accent() : props.cell === "unknown" ? page().text : props.cell === "off" || props.cell === "maybe" ? page().sub : levelColor("bad"));
  return (
    <If when={!word()} else={<Text style={{ fontSize: 12, fontWeight: props.cell === "off" || props.cell === "unknown" ? 400 : 600, color: ink() }}>{word()}</Text>}>
      <If when={props.cell !== "none"} else={<View style={{ width: 8, height: 1.5, borderRadius: 1, backgroundColor: fade(page().sub, 0.4) }} />}>
        <View style={{ width: 13, height: 13, borderRadius: 7, borderWidth: full() ? 0 : 2, borderColor: accent(), backgroundColor: full() ? accent() : "transparent" }} />
      </If>
    </If>
  );
}
