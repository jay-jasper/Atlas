// 盖在屏幕上的两种选择：拖出一块格子放窗口，和选一个窗口补上另一半。
import { effect, Image, keymap, type Point, Scroll, signal, Text, View } from "nsh";
import { Window, type WindowRef } from "nsh/desktop";
import { t } from "nsh/i18n";
import { type AssistRequest, type Box, type GridRequest, toBounds } from "../runner";
import { colors } from "../state";

type Cell = { x: number; y: number };

/** 两个角之间占哪些格。 */
export function span(a: Cell, b: Cell): { x: number; y: number; w: number; h: number } {
  const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)];
  return { x, y, w: Math.abs(a.x - b.x) + 1, h: Math.abs(a.y - b.y) + 1 };
}

let opened: WindowRef | undefined;

/** 同一时间只有一个。怎么关掉的都会回答一次。 */
function open<T>(id: string, area: Box, done: (chosen: T | null) => void, body: (choose: (chosen: T | null) => void) => ReturnType<typeof View>): void {
  opened?.close();
  let answer: T | null = null;
  const window = Window.open(() => body((chosen) => {
    answer = chosen;
    window.close();
  }), {
    id, kind: "popup", transparent: true, shadow: false, closeOnBlur: true, closeOnEscape: true, defaultSize: toBounds(area).size,
  });
  opened = window;
  window.setBounds(toBounds(area));
  window.on("close", () => {
    if (opened === window) opened = undefined;
    done(answer);
  });
}

export const openGrid = (request: GridRequest, done: (chosen: Box | null) => void) =>
  open<Box>("grid", request.area, done, (choose) => <Grid request={request} choose={choose} />);
export const openAssist = (request: AssistRequest, done: (chosen: number | null) => void) =>
  open<number>("assist", request.area, done, (choose) => <Assist request={request} choose={choose} />);

export function Grid(props: { request: GridRequest; choose: (chosen: Box | null) => void }) {
  const columns = Math.min(24, Math.max(1, Math.round(props.request.columns)));
  const rows = Math.min(24, Math.max(1, Math.round(props.request.rows)));
  const [, , width, height] = props.request.area;
  const from = signal<Cell | null>(null);
  const to = signal<Cell | null>(null);
  const chosen = () => (from() && to() ? span(from()!, to()!) : null);
  const cell = ({ x, y }: Point): Cell => ({
    x: Math.min(columns - 1, Math.max(0, Math.floor((x / width) * columns))), y: Math.min(rows - 1, Math.max(0, Math.floor((y / height) * rows))),
  });
  const finish = () => {
    const s = chosen();
    props.choose(s && [s.x / columns, s.y / rows, s.w / columns, s.h / rows]);
  };
  effect(() => {
    const steps = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] } as const;
    for (const [key, [dx, dy]] of Object.entries(steps)) {
      const go = (extend: boolean) => () => {
        const at = to();
        const next = at ? { x: Math.min(columns - 1, Math.max(0, at.x + dx)), y: Math.min(rows - 1, Math.max(0, at.y + dy)) } : { x: 0, y: 0 };
        to.set(next);
        if (!extend || !from()) from.set(next);
      };
      keymap.bind(key, go(false), { when: "always", scope: "window", repeat: true });
      keymap.bind(`shift+${key}`, go(true), { when: "always", scope: "window", repeat: true });
    }
    keymap.bind("enter", finish, { when: "always", scope: "window" });
  });
  let dragging = false;
  return (
    <View
      testID="grid"
      accessibilityLabel={t("grid.label")}
      onPressDown={(e) => {
        dragging = true;
        from.set(cell(e.position));
        to.set(cell(e.position));
      }}
      onMouseMove={(e) => {
        if (dragging) to.set(cell(e.position));
      }}
      onMouseUp={() => {
        if (dragging) finish();
      }}
      style={{ flex: 1 }}
    >
      <Each of={Array.from({ length: columns * rows }, (_, i) => i)} key={(i) => i}>
        {(i) => (
          <View
            style={{
              position: "absolute", pointerEvents: "none", left: ((i() % columns) * width) / columns + 3, top: (Math.floor(i() / columns) * height) / rows + 3,
              width: width / columns - 6, height: height / rows - 6, borderRadius: 10, opacity: 0.55, backgroundColor: colors().shore,
            }}
          />
        )}
      </Each>
      <If when={chosen()}>
        {(s) => (
          <View
            testID="chosen"
            role="status"
            accessibilityLabel={t("grid.area", { column: s().x + 1, row: s().y + 1, width: s().w, height: s().h })}
            style={{
              position: "absolute", pointerEvents: "none", left: (s().x * width) / columns + 3, top: (s().y * height) / rows + 3,
              width: (s().w * width) / columns - 6, height: (s().h * height) / rows - 6,
              borderRadius: 12, borderWidth: 3, borderColor: colors().text, backgroundColor: colors().selected, opacity: 0.85,
            }}
          />
        )}
      </If>
    </View>
  );
}

const CARD = 200;

export function Assist(props: { request: AssistRequest; choose: (chosen: number | null) => void }) {
  return (
    <View onPress={() => props.choose(null)} style={{ flex: 1, padding: 12 }}>
      <View style={{ flex: 1, borderRadius: 16, backgroundColor: colors().panel, opacity: 0.96 }}>
        <Scroll style={{ flex: 1 }}>
          <View accessibilityLabel={t("assist.label")} style={{ padding: 24, gap: 12, flexDirection: "row", flexWrap: "wrap", justifyContent: "center" }}>
            <Each of={props.request.windows} key={(w) => w.id}>
              {(w) => (
                <View
                  role="button"
                  accessibilityLabel={[w().name, w().title].filter(Boolean).join("，")}
                  onPress={() => props.choose(w().id)}
                  style={{ width: CARD, padding: 16, gap: 8, borderRadius: 12, alignItems: "center", backgroundColor: colors().shore }}
                  hoverStyle={{ backgroundColor: colors().selected }}
                >
                  <If when={w().icon} else={<View style={{ width: 48, height: 48 }} />}>
                    {(icon) => <Image src={icon()} style={{ width: 48, height: 48 }} />}
                  </If>
                  <Text style={{ fontSize: 15, color: colors().text, numberOfLines: 1 }}>{w().name ?? ""}</Text>
                  <Text style={{ fontSize: 13, color: colors().sub, numberOfLines: 1 }}>{w().title}</Text>
                </View>
              )}
            </Each>
          </View>
        </Scroll>
      </View>
    </View>
  );
}
