// 工具自己的窗口。清单里的命令写了 `window`，而且用户没选"搜索面板里"时才有。
// 外框和搜索框由 Atlas 画，里面和旁边的预览由工具画。
import { cleanup, effect, host, type JSX, signal, View } from "nsh";
import { colors, post } from "./host";

export interface Frame {
  /** 光标旁的小窗、屏幕底边的横条、屏幕侧边的竖条。 */
  shape: "caret" | "bottom" | "side";
  /** 预览放在哪边，Atlas 按屏幕上的空位定。 */
  preview: "left" | "right" | "above";
  /** 主体多大；`top` 是最上面留给搜索框的高，`end` 是搜索框那行最右边 Atlas 自己用的宽。 */
  width: number;
  height: number;
  top: number;
  end: number;
}

const current = signal<Frame | null>(null);
host.on("window", (event) => current.set(event as unknown as Frame | null));
/** 现在的窗口；在搜索面板里是 `null`。 */
export const frame = () => current();

export const PREVIEW_WIDTH = 320;
const GAP = 8;

export interface FloatingProps {
  children: JSX.Element;
  /** 搜索框右边放什么，要写占多宽。 */
  corner?: JSX.Element;
  cornerWidth?: number;
  /** 主体旁边的预览。没有选中项时不要给。 */
  preview?: () => JSX.Element;
  /** 预览对着主体的哪里：竖着排时是上边，横着排时是中间。 */
  at?: number;
}

/** 窗口里的主体，和旁边单独一块预览。 */
export function Floating(props: FloatingProps) {
  const height = signal(0);
  effect(() => post("ui.set", { beside: props.preview !== undefined, corner: props.cornerWidth ?? 0 }));
  cleanup(() => post("ui.set", { beside: false, corner: 0 }));
  const box = () => frame()!;
  const main = () => ({ right: { left: 0, top: 0 }, left: { right: 0, top: 0 }, above: { left: 0, bottom: 0 } })[box().preview];
  const beside = () => {
    const { width, preview } = box();
    if (preview === "above") return { left: Math.min(Math.max((props.at ?? 0) - PREVIEW_WIDTH / 2, 0), width - PREVIEW_WIDTH), bottom: box().height + GAP };
    const top = Math.min(Math.max(props.at ?? 0, 0), Math.max(box().height - height(), 0));
    return preview === "right" ? { left: width + GAP, top } : { right: width + GAP, top };
  };
  return (
    <If when={frame()}>
      <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }}>
        <View style={{ position: "absolute", width: box().width, height: box().height, ...main() }}>
          <View style={{ height: box().top, paddingRight: box().end, flexDirection: "row", alignItems: "center", justifyContent: "flex-end" }}>{props.corner}</View>
          <View style={{ flex: 1 }}>{props.children}</View>
        </View>
        <If when={props.preview !== undefined}>
          <View
            role="group"
            onLayout={({ bounds }) => height.set(bounds.size.height)}
            style={{
              position: "absolute", width: PREVIEW_WIDTH, maxHeight: 400, padding: 12, borderRadius: 16, overflow: "hidden",
              glassEffect: "regular", backdropFilter: "blur(30px)", backgroundColor: colors().fill, ...beside(),
            }}
          >
            {props.preview?.()}
          </View>
        </If>
      </View>
    </If>
  );
}
