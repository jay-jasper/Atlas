// 列表右边的预览。只有两种：窗口会落在哪，图片长什么样。
import { Shell } from "atlas-native";
import { computed, Image, View } from "nsh";
import { t } from "nsh/i18n";
import type { Row } from "../search";
import { colors } from "../state";
import { alpha } from "../theme";
import { commands } from "../tools";
import { accent } from "./parts";

export const PREVIEW_WIDTH = 280;
const PICTURES = /\.(png|jpe?g|gif|webp|heic|bmp|tiff?|svg)$/i;

/** 这一条有没有预览。 */
export const hasPreview = (row: Row | undefined) =>
  !!row && ((row.kind === "file" && PICTURES.test(row.value)) || (row.kind === "command" && !!commands().get(row.id)?.preview));

export function Preview(props: { row: Row }) {
  const frame = () => (props.row.kind === "command" ? commands().get(props.row.id)?.preview?.frame : undefined);
  // 主屏能放窗口的部分，只为了画出对的长宽比
  const screen = computed(() => Shell.screens()[0] ?? [0, 0, 16, 10]);
  const width = PREVIEW_WIDTH - 40;
  const height = () => Math.min(200, (width * screen()[3]!) / screen()[2]!);
  return (
    <View accessibilityLabel={t("preview.label")} style={{ width: PREVIEW_WIDTH, padding: 20, alignItems: "center", justifyContent: "center" }}>
      <If when={frame()} else={<Image src={props.row.value} style={{ width, height: 260, objectFit: "contain", borderRadius: 8 }} />}>
        {(place) => <Landing frame={place()} width={width} height={height()} radius={10} inset={4} />}
      </If>
    </View>
  );
}

/** 屏幕缩略图，和窗口会落到的位置。`frame` 是左、上、宽、高占屏幕的比例。 */
export function Landing(props: { frame: number[]; width: number; height: number; radius: number; inset: number }) {
  const at = (n: number, of: number) => n * (of - props.inset);
  return (
    <View style={{ width: props.width, height: props.height, borderRadius: props.radius, backgroundColor: alpha(colors().text, 0.12) }}>
      <View
        testID="landing"
        style={{
          position: "absolute", left: at(props.frame[0]!, props.width) + props.inset / 2 + 1, top: at(props.frame[1]!, props.height) + props.inset / 2 + 1,
          width: at(props.frame[2]!, props.width) - 2, height: at(props.frame[3]!, props.height) - 2, borderRadius: props.radius / 2, backgroundColor: accent(),
        }}
      />
    </View>
  );
}
