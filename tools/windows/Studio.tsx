// 窗口管理的大窗口：先看到你的窗口和你的键位；拖动、整套布局、手感各一页。
import { Desk, DeskBar, type FrontWindow, type Rect, say, Segments, windows } from "atlas-sdk";
import { cleanup, effect, resource, signal, Storage } from "nsh";
import { windowState } from "nsh/desktop";
import { loadSaved } from "./Custom";
import { Drag } from "./Drag";
import { Draw } from "./Draw";
import { Feel } from "./Feel";
import { refreshKeys } from "./keys";
import { Layouts } from "./Layouts";
import type { Saved } from "./moves";
import { Allow } from "./parts";
import { Places } from "./Places";
import { Start, type StartProps } from "./Start";

/** 屏幕有多大，和大窗口后面的窗口。 */
export interface Around {
  screens: FrontWindow["screens"];
  /** 用户在哪块屏。 */
  screen: number;
  /** 会动的那个：大窗口后面最靠前的。 */
  behind: FrontWindow | null;
  /** 其他窗口占着哪，只为了画得像。 */
  others: { screen: number; frame: Rect }[];
  /** macOS 自己的贴靠开着。 */
  system: boolean;
}
/** 没有权限时不知道屏幕多大，先按这个画。 */
const PLAIN: FrontWindow["screens"][number] = { frame: [0, 0, 1440, 900], area: [0, 25, 1440, 875] };
/** 没有权限时，隔多久看一次有没有允许。 */
const LOOK_MS = 1500;

export type Page = "places" | "drag" | "layouts" | "feel";
export interface StudioProps extends Omit<StartProps, "look"> {
  /** 一打开就到哪一页，不写是“位置”。 */
  open?: Page;
  ignored: string[];
  /** 没有权限是 `null`。 */
  look: () => Promise<Around | null>;
  /** 对后面那个窗口运行一条命令。 */
  run: (command: string) => Promise<unknown>;
}
export function Studio(props: StudioProps) {
  void loadSaved();
  const where = signal<Page>(props.open ?? "places");
  const drawing = signal<{ own?: Saved; remove?: boolean } | null>(null);
  /** 第一次打开。还没查到是 `null`；指明要去哪一页的不拦。 */
  const fresh = signal<boolean | null>(props.open ? false : null);
  if (!props.open) void Storage.getItem("started").then((seen) => fresh.set(!seen), () => fresh.set(false));
  const started = () => {
    fresh.set(false);
    void Storage.setItem("started", "yes").catch((error: unknown) => console.warn(String(error)));
  };
  const moves = signal(0);
  // 切回来时，后面的窗口可能换了。大窗口不在最前面时看不出谁在它后面，留着上次的
  let before: Around | null | undefined;
  const around = resource(() => `${windowState()?.focused ? "front" : "away"} ${moves()}`, async (now): Promise<Around | null> => {
    // 问不到时（例如最前面的应用没有窗口）不能当成没有权限
    const next = await props.look().catch(() => before ?? { screens: [PLAIN], screen: 0, behind: null, others: [], system: false });
    before = next && before && now.startsWith("away") ? { ...next, behind: before.behind, others: before.others } : next;
    return before;
  });
  /** 动完再看一眼，图上画的就是它真正停在哪。 */
  const then = async (job: Promise<unknown>) => {
    try {
      await job;
    } finally {
      moves.set(moves() + 1);
    }
  };
  // 用户可能在 Atlas 里改过键
  effect(() => { if (windowState()?.focused) void refreshKeys(); });
  const denied = () => around() === null;
  effect(() => {
    if (!denied()) return;
    const timer = setInterval(() => void windows.status().then((now) => { if (now.allowed !== "none") moves.set(moves() + 1); }, () => {}), LOOK_MS);
    cleanup(() => clearInterval(timer));
  });

  const chosen = signal<number | null>(null);
  const screens = () => (around()?.screens.length ? around()!.screens : [PLAIN]);
  const at = () => Math.min(chosen() ?? around()?.screen ?? 0, screens().length - 1);
  const screen = () => screens()[at()]!;
  const draw = (own?: Saved, remove?: boolean) => drawing.set({ own, remove });

  return (
    <Desk>
      <If when={fresh()}><Start look={props.look} place={props.place} back={props.back} rectangle={props.rectangle} done={started} /></If>
      <If when={fresh() === false ? drawing() : null}>
        {(one) => <Draw screen={screen()} own={one().own} remove={one().remove} behind={around()?.behind?.name} place={(saved) => then(props.place(saved, at()))} back={() => drawing.set(null)} />}
      </If>
      <If when={fresh() === false && !drawing()}>
        <DeskBar clear title={say("窗口管理", "Window management")}>
          <If when={(where() === "places" || where() === "drag") && screens().length > 1}>
            <Segments label={say("哪块屏幕", "Display")} value={String(at())} options={screens().map((_, i) => ({ value: String(i), title: say(`屏幕 ${i + 1}`, `Display ${i + 1}`) }))} onChange={(i) => chosen.set(Number(i))} />
          </If>
          <Segments label={say("看哪一页", "Page")} value={where()} options={[{ value: "places", title: say("位置", "Positions") }, { value: "drag", title: say("拖动", "Dragging") }, { value: "layouts", title: say("布局", "Layouts") }, { value: "feel", title: say("手感和设置", "Feel and settings") }]} onChange={where.set} />
        </DeskBar>
        <If when={denied() && where() !== "places"}><Allow slim /></If>
        <If when={where() === "places"}>
          <If when={denied()} else={<If when={around()}>{(now) => <Places around={now()} at={at()} place={(saved, screen) => then(props.place(saved, screen))} run={(command) => then(props.run(command))} draw={draw} />}</If>}><Allow /></If>
        </If>
        <If when={where() === "drag"}><Drag screen={screen()} system={around()?.system === true} draw={() => draw()} /></If>
        <If when={where() === "layouts"}><Layouts ignored={props.ignored} /></If>
        <If when={where() === "feel"}><Feel screen={screen()} /></If>
      </If>
    </Desk>
  );
}
