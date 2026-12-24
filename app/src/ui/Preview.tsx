// 列表右边的预览。只有两种：窗口会落在哪，图片长什么样。
import { Shell } from "atlas-native";
import { computed, Image, View } from "nsh";
import { t } from "nsh/i18n";
import type { Row } from "../search";
import { colors } from "../state";
import { commands } from "../tools";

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
        {(place) => (
          <View style={{ width, height: height(), borderRadius: 10, backgroundColor: colors().water }}>
            <View
              testID="landing"
              style={{
                position: "absolute", left: place()[0]! * width + 2, top: place()[1]! * height() + 2, width: place()[2]! * width - 4, height: place()[3]! * height() - 4,
                borderRadius: 8, borderWidth: 2, borderColor: colors().text, backgroundColor: colors().land,
              }}
            />
          </View>
        )}
      </If>
    </View>
  );
}
