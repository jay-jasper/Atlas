import { Image, Scroll, signal, Text, View } from "nsh";
import { t } from "nsh/i18n";
import { CATEGORIES, type CategoryId } from "../categories";
import { CELL, COLUMNS, type Shown, shown, TILE } from "../map";
import { colors } from "../state";
import { commands, moveIsland, visibleMap } from "../tools";
import { alpha } from "../theme";

/** 每格岛的轮廓和错开多少，按格子轮流用，所以同一座岛每次都一样。 */
const SHAPES = [
  { corners: [38, 30, 44, 28], x: -4, y: -4 },
  { corners: [28, 42, 30, 40], x: 2, y: 5 },
  { corners: [40, 28, 36, 46], x: 4, y: -3 },
  { corners: [32, 46, 34, 40], x: 3, y: 4 },
  { corners: [42, 34, 46, 30], x: -3, y: -2 },
] as const;

export interface ToolMapProps {
  selected: string | null;
  run: (command: string) => void;
  openCategory: (category: CategoryId) => void;
}

export function ToolMap(props: ToolMapProps) {
  const rows = () => Math.max(1, ...shown(visibleMap()).map((i) => Math.floor(i.slot / COLUMNS) + 1));
  return (
    <Scroll
      accessibilityLabel={t("map.label")}
      style={{ height: Math.min(rows(), 2) * CELL.height, marginHorizontal: 13, borderRadius: 14, backgroundColor: colors().water }}
    >
      <View style={{ width: CELL.width * COLUMNS, height: rows() * CELL.height }}>
        <Each of={shown(visibleMap())} key={(island) => island.category}>
          {(island) => <IslandView island={island()} selected={props.selected} run={props.run} openCategory={props.openCategory} />}
        </Each>
      </View>
    </Scroll>
  );
}

function IslandView(props: ToolMapProps & { island: Shown }) {
  const drag = signal({ x: 0, y: 0 });
  const shape = () => SHAPES[props.island.slot % SHAPES.length]!;
  const category = () => props.island.category as CategoryId;
  const drop = ({ translation }: { translation: { x: number; y: number } }) => {
    const { slot } = props.island;
    const column = (slot % COLUMNS) + Math.round(translation.x / CELL.width);
    const row = Math.floor(slot / COLUMNS) + Math.round(translation.y / CELL.height);
    drag.set({ x: 0, y: 0 });
    if (column >= 0 && column < COLUMNS && row >= 0) moveIsland(slot, row * COLUMNS + column);
  };
  return (
    <View
      style={{
        position: "absolute", width: CELL.width, height: CELL.height, alignItems: "center", justifyContent: "center",
        left: (props.island.slot % COLUMNS) * CELL.width, top: Math.floor(props.island.slot / COLUMNS) * CELL.height,
        translate: [shape().x + drag().x, shape().y + drag().y],
      }}
    >
      <View
        role="group"
        accessibilityLabel={t(`category.${category()}`)}
        onPanEnd={drop}
        style={{
          paddingHorizontal: 12, paddingTop: 10, paddingBottom: 8, backgroundColor: colors().land,
          borderTopLeftRadius: shape().corners[0], borderTopRightRadius: shape().corners[1],
          borderBottomRightRadius: shape().corners[2], borderBottomLeftRadius: shape().corners[3],
          boxShadow: `0 0 0 7px ${colors().shore}, 0 0 0 8px ${alpha(colors().text, 0.18)}`,
        }}
      >
        <View role="button" onPress={() => props.openCategory(category())} style={{ height: 28, justifyContent: "center", paddingHorizontal: 8 }}>
          <Text style={{ fontSize: 13, fontWeight: 600, color: colors().text }}>{t(`category.${category()}`)}</Text>
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", width: Math.min(tileCount(props.island), 3) * TILE }}>
          <Each of={props.island.icons} key="index">
            {(id) => (
              <If when={id()} else={<View style={{ width: TILE, height: TILE }} />}>
                {(command) => <Tile id={command()} category={category()} selected={props.selected === command()} run={props.run} />}
              </If>
            )}
          </Each>
          <If when={props.island.more > 0}>
            <View
              role="button"
              accessibilityState={{ selected: props.selected === `more:${category()}` }}
              onPress={() => props.openCategory(category())}
              style={{
                width: TILE, height: TILE, borderRadius: 12, alignItems: "center", justifyContent: "center",
                backgroundColor: props.selected === `more:${category()}` ? colors().selected : "transparent",
              }}
            >
              <Text style={{ fontSize: 12, color: colors().text }}>{t("map.more", { count: props.island.more })}</Text>
            </View>
          </If>
        </View>
      </View>
    </View>
  );
}

const tileCount = (island: Shown) => island.icons.length + (island.more ? 1 : 0);

function Tile(props: { id: string; category: CategoryId; selected: boolean; run: (id: string) => void }) {
  const command = () => commands().get(props.id);
  const off = () => command()?.tool.enabled === false;
  return (
    <View
      role="button"
      accessibilityLabel={`${command()?.title ?? ""}${off() ? `，${t("tool.off")}` : ""}`}
      accessibilityState={{ selected: props.selected }}
      onPress={() => props.run(props.id)}
      style={{
        width: TILE, height: TILE, paddingTop: 4, borderRadius: 12, alignItems: "center", gap: 4,
        backgroundColor: props.selected ? colors().selected : "transparent",
      }}
    >
      <View
        style={{
          width: 42, height: 42, borderRadius: 12, alignItems: "center", justifyContent: "center",
          backgroundColor: off() ? alpha(colors().text, 0.35) : CATEGORIES[props.category],
        }}
      >
        <Image src={command()?.icon ?? ""} style={{ width: 22, height: 22 }} />
      </View>
      <Text style={{ fontSize: 12, color: colors().text, numberOfLines: 1, maxWidth: TILE - 4 }}>{command()?.title ?? ""}</Text>
    </View>
  );
}
