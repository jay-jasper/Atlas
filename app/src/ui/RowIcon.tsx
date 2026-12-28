import { Shell } from "atlas-native";
import { Image, signal, View } from "nsh";
import all from "../../assets/all.svg";
import answer from "../../assets/answer.svg";
import { CATEGORIES, PALETTE, type PaletteColor } from "../categories";
import files from "../../assets/files.svg";
import command from "../../assets/command.svg";
import { offers } from "../market";
import { answers } from "../runner";
import type { Row } from "../search";
import { colors } from "../state";
import { alpha } from "../theme";
import { commands, type Tool, toolOf } from "../tools";

/** 取过的图标留着，再搜到时马上显示。 */
const loaded = new Map<string, string>();

/** 工具的图标：白色线条，底色从浅到深，像系统的应用图标。 */
export function Badge(props: { size: number; color: Pick<Tool, "color" | "category"> | PaletteColor; icon?: string; off?: boolean; all?: boolean }) {
  const shades = () => PALETTE[typeof props.color === "string" ? props.color : (props.color.color ?? CATEGORIES[props.color.category])];
  const inner = () => Math.round(props.size * 0.6);
  return (
    <View
      style={{
        width: props.size, height: props.size, borderRadius: props.size * 0.26, alignItems: "center", justifyContent: "center",
        backgroundColor: props.off ? alpha(colors().text, 0.35) : shades()[1],
        backgroundImage: props.off ? undefined : `linear-gradient(${shades()[0]}, ${shades()[1]})`,
      }}
    >
      <Image src={props.all ? all : (props.icon ?? answer)} style={{ width: inner(), height: inner() }} />
    </View>
  );
}

export function RowIcon(props: { row: Row }) {
  const { id, kind, value } = props.row;
  if (kind === "answer") return <Badge size={28} color="indigo" />;
  if (kind === "place") return <Badge size={28} color="blue" icon={files.url} />;
  if (kind === "result") {
    const { tool, color } = answers()[Number(id)] ?? { tool: "", color: null };
    if (color) return <View style={{ width: 28, height: 28, borderRadius: 7, borderWidth: 1, borderColor: alpha(colors().text, 0.15), backgroundColor: color }} />;
    return <Badge size={28} color={toolOf(tool) ?? "gray"} icon={toolOf(tool)?.commands[0]?.icon ?? command.url} />;
  }
  if (kind === "offer") {
    const offer = offers().find((one) => one.id === id);
    return <Badge size={28} color={offer ?? "indigo"} icon={toolOf(id)?.commands[0]?.icon ?? command.url} />;
  }
  if (kind === "command" || kind === "tool") {
    const tool = kind === "tool" ? toolOf(id) : commands().get(id)?.tool;
    const icon = kind === "tool" ? tool?.commands[0]?.icon : commands().get(id)?.icon;
    return <Badge size={28} color={tool ?? "indigo"} icon={icon ?? ""} off={tool?.enabled === false} />;
  }
  const src = signal(loaded.get(value) ?? "");
  if (!src()) {
    void Shell.icon(value).then((file) => {
      if (!file) return;
      loaded.set(value, file);
      src.set(file);
    });
  }
  return (
    <View style={{ width: 28, height: 28 }}>
      <If when={src()}>{(file) => <Image src={file()} style={{ width: 28, height: 28, objectFit: "contain" }} />}</If>
    </View>
  );
}
