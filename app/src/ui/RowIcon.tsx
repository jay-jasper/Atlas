import { Shell } from "atlas-native";
import { Image, platform, signal, View } from "nsh";
import all from "../../assets/all.svg";
import answer from "../../assets/answer.svg";
import { type PaletteColor, shadesOf } from "../categories";
import files from "../../assets/files.svg";
import command from "../../assets/command.svg";
import { settingAt } from "../find";
import { everyOffer } from "../market";
import { goOf } from "../elsewhere";
import { answers } from "../runner";
import type { Row } from "../search";
import { colors } from "../state";
import { SUMS_PAGE } from "../sums";
import { alpha } from "../theme";
import { commands, iconOf, type Tool, toolOf } from "../tools";
import { SYMBOLS } from "./pages";
import { Symbol } from "./parts";

/** 取过的图标留着，再搜到时马上显示。 */
const loaded = new Map<string, string>();

/** 一个工具，或者市场里还没装的那个。 */
type Whole = Pick<Tool, "color" | "category" | "logo"> & { icon?: string | null; commands?: { icon?: string }[] };
/** 工具的图标：白色线条，底色从浅到深，像系统的应用图标。`color` 给了整个工具、又没写 `icon` 的，有自己的彩色图标就用那张。 */
export function Badge(props: { size: number; color: Whole | PaletteColor; icon?: string; off?: boolean; all?: boolean }) {
  const shades = () => shadesOf(props.color);
  const whole = () => (typeof props.color === "object" ? props.color : undefined);
  const logo = () => (props.icon === undefined ? whole()?.logo : undefined);
  const glyph = () => props.icon ?? whole()?.icon ?? whole()?.commands?.[0]?.icon ?? (whole() ? command.url : answer);
  const inner = () => Math.round(props.size * 0.6);
  return (
    <If when={logo()} else={
    <View
      style={{
        width: props.size, height: props.size, borderRadius: props.size * 0.26, alignItems: "center", justifyContent: "center",
        backgroundColor: props.off ? alpha(colors().text, 0.35) : shades()[1],
        backgroundImage: props.off ? undefined : `linear-gradient(${shades()[0]}, ${shades()[1]})`,
      }}
    >
      <Image src={props.all ? all : glyph()} style={{ width: inner(), height: inner() }} />
    </View>
    }>
      {(src) => <Image src={src()} style={{ width: props.size, height: props.size, borderRadius: props.size * 0.225, opacity: props.off ? 0.45 : 1 }} />}
    </If>
  );
}

/** 设置、去处这些 Atlas 自己的：一小块单色的，不和工具的彩色图标抢。 */
function Plain(props: { name: string; size: number }) {
  return (
    <View style={{ width: props.size, height: props.size, borderRadius: props.size * 0.26, alignItems: "center", justifyContent: "center", backgroundColor: alpha(colors().text, 0.1) }}>
      <Symbol name={props.name} size={Math.round(props.size * 0.46)} color={colors().text} />
    </View>
  );
}
const GO: Record<string, string> = { web: "globe", dict: "character.book.closed", files: "doc", inside: "doc.text.magnifyingglass", market: "bag" };

export function RowIcon(props: { row: Row; size?: number }) {
  const { id, kind, value } = props.row;
  const size = props.size ?? 28;
  if (kind === "setting") return <Plain size={size} name={SYMBOLS[settingAt(id).page]} />;
  if (kind === "system" && platform.os !== "macos") return <Plain size={size} name="gear" />;
  if (kind === "tray") return <Plain size={size} name={SYMBOLS.bar} />;
  if (kind === "chain") return <Plain size={size} name="point.topleft.down.to.point.bottomright.curvepath" />;
  if (kind === "link") return <Plain size={size} name="link" />;
  if (kind === "go") {
    const command = commands().get(goOf(props.row));
    return command ? <Badge size={28} color={command.tool} icon={command.icon} /> : <Plain size={size} name={GO[goOf(props.row)] ?? "arrow.up.right"} />;
  }
  if (kind === "color") return <View style={{ width: 28, height: 28, borderRadius: 7, borderWidth: 1, borderColor: alpha(colors().text, 0.15), backgroundColor: props.row.tint }} />;
  if (kind === "answer") return <Badge size={28} color="indigo" />;
  if (kind === "place") return id === SUMS_PAGE ? <Badge size={size} color="indigo" /> : <Badge size={size} color="blue" icon={files.url} />;
  if (kind === "result") {
    const { tool, color } = answers()[Number(id)] ?? { tool: "", color: null };
    if (color) return <View style={{ width: 28, height: 28, borderRadius: 7, borderWidth: 1, borderColor: alpha(colors().text, 0.15), backgroundColor: color }} />;
    return <Badge size={28} color={toolOf(tool) ?? "gray"} icon={toolOf(tool) ? undefined : command.url} />;
  }
  if (kind === "offer") {
    const offer = everyOffer().find((one) => one.id === id);
    return <Badge size={28} color={offer ?? "indigo"} icon={offer ? undefined : command.url} />;
  }
  if (kind === "command" || kind === "tool") {
    const tool = kind === "tool" ? toolOf(id) : commands().get(id)?.tool;
    const own = commands().get(id);
    const icon = kind === "tool" || !own ? undefined : iconOf(own);
    return <Badge size={28} color={tool ?? "indigo"} icon={tool ? icon : ""} off={tool?.enabled === false} />;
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
    <View style={{ width: size, height: size }}>
      <If when={src()}>{(file) => <Image src={file()} style={{ width: size, height: size, objectFit: "contain" }} />}</If>
    </View>
  );
}
