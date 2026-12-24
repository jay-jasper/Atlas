import { Shell } from "atlas-native";
import { Image, signal, View } from "nsh";
import answer from "../../assets/answer.svg";
import { CATEGORIES } from "../categories";
import type { Row } from "../search";
import { commands } from "../tools";

/** 取过的图标留着，再搜到时马上显示。 */
const loaded = new Map<string, string>();

export function RowIcon(props: { row: Row }) {
  const { kind, value } = props.row;
  const command = kind === "command" ? commands().get(props.row.id) : undefined;
  if (kind === "answer" || kind === "command") {
    return (
      <View
        style={{
          width: 28, height: 28, borderRadius: 7, alignItems: "center", justifyContent: "center",
          backgroundColor: command ? CATEGORIES[command.tool.category] : CATEGORIES.developer,
        }}
      >
        <Image src={command?.icon ?? answer} style={{ width: 18, height: 18 }} />
      </View>
    );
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
